"""Narration audio synthesis (OpenAI / Gemini) and the parallel audio map builder."""

import base64
import os
import re
import struct
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

from core.config import _env_number


# ======================================================================================
# 2. Large-model TTS
# ======================================================================================

def _clean_for_tts(text):
    return re.sub(r"\*\*([^*]+)\*\*", r"\1", text).strip()


def _pcm_to_wav(pcm_bytes, rate=24000, channels=1, sample_width=2):
    """Wrap raw little-endian PCM16 (what Gemini TTS returns) into a WAV container."""
    data_len = len(pcm_bytes)
    byte_rate = rate * channels * sample_width
    header = b"RIFF" + struct.pack("<I", 36 + data_len) + b"WAVE"
    header += b"fmt " + struct.pack("<IHHIIHH", 16, 1, channels, rate, byte_rate, channels * sample_width, sample_width * 8)
    header += b"data" + struct.pack("<I", data_len)
    return header + pcm_bytes


def _openai_tts_settings(voice=None):
    """Keep speech credentials separate from the feedback-model endpoint when configured."""
    dedicated_key = os.environ.get("OPENAI_TTS_API_KEY")
    if dedicated_key:
        api_key = dedicated_key
        # With a dedicated key and no override, use the official OpenAI endpoint.
        base_url = os.environ.get("OPENAI_TTS_BASE_URL")
        default_model = "gpt-4o-mini-tts"
    elif os.environ.get("OPENAI_API_KEY"):
        api_key = os.environ["OPENAI_API_KEY"]
        base_url = os.environ.get("OPENAI_BASE_URL")
        default_model = "gpt-4o-mini-tts"
    else:
        api_key = os.environ.get("api_key")
        base_url = os.environ.get("api_base")
        # The currently configured compatible endpoint exposes tts-1 but not the newer
        # gpt-4o-mini-tts or tts-1-hd speech models.
        default_model = "tts-1"

    model = os.environ.get("OPENAI_TTS_MODEL", default_model)
    default_voice = "marin" if model == "gpt-4o-mini-tts" else "nova"
    selected_voice = voice or os.environ.get("OPENAI_TTS_VOICE", default_voice)
    return api_key, base_url, model, selected_voice


def synthesize_openai(text, voice=None):
    from openai import OpenAI

    api_key, base_url, model, selected_voice = _openai_tts_settings(voice)
    client_args = {
        "api_key": api_key,
        "timeout": _env_number("TTS_TIMEOUT_SECONDS", 120),
        "max_retries": max(0, _env_number("TTS_MAX_RETRIES", 1, int)),
    }
    if base_url:
        client_args["base_url"] = base_url
    client = OpenAI(**client_args)
    request = {"model": model, "voice": selected_voice, "input": text}
    if model not in ("tts-1", "tts-1-hd"):
        request["instructions"] = (
            "Speak like a warm, calm math tutor in a natural conversation. Use clear phrasing, "
            "gentle emphasis, and brief pauses at sentence boundaries. Avoid an announcer-like "
            "or robotic delivery."
        )
    resp = client.audio.speech.create(**request)
    return "audio/mpeg", resp.content


def synthesize_gemini(text, voice="Puck"):
    from google import genai
    from google.genai import types
    client = genai.Client(api_key=os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY"))
    resp = client.models.generate_content(
        model=os.environ.get("GEMINI_TTS_MODEL", "gemini-2.5-flash-preview-tts"),
        contents="Say in an upbeat, encouraging tutor voice at a natural pace: " + text,
        config=types.GenerateContentConfig(
            response_modalities=["AUDIO"],
            speech_config=types.SpeechConfig(
                voice_config=types.VoiceConfig(
                    prebuilt_voice_config=types.PrebuiltVoiceConfig(voice_name=voice)
                )
            ),
        ),
    )
    pcm = resp.candidates[0].content.parts[0].inline_data.data
    return "audio/wav", _pcm_to_wav(pcm)


def synthesize(text, provider, voice):
    if provider == "openai":
        return synthesize_openai(text, voice)
    if provider == "gemini":
        return synthesize_gemini(text, voice or "Puck")
    raise ValueError(f"Unknown TTS provider: {provider}")


def pick_provider():
    p = os.environ.get("TTS_PROVIDER", "").lower()
    if p:
        return p
    # OpenAI Speech is the default for both standard and compatible-endpoint credentials.
    if os.environ.get("OPENAI_API_KEY") or os.environ.get("api_key"):
        return "openai"
    if os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY"):
        return "gemini"
    return "none"


def build_audio_map(steps, provider, voice):
    """Return {str(index): data-uri} of narrated audio per step (empty if provider none)."""
    if provider == "none":
        print("  [tts] no provider — page will use browser TTS.", file=sys.stderr)
        return {}

    started = time.monotonic()
    jobs = []
    for index, step in enumerate(steps):
        text = _clean_for_tts(step["text"])
        if text:
            jobs.append((index, text))
    if not jobs:
        return {}

    try:
        configured_workers = int(os.environ.get("TTS_MAX_WORKERS", "4"))
    except ValueError:
        configured_workers = 4
    max_workers = max(1, min(configured_workers, len(jobs), 8))
    if provider == "openai":
        _, _, model, selected_voice = _openai_tts_settings(voice)
        print(f"  [tts] OpenAI model={model}, voice={selected_voice}", file=sys.stderr)
    print(f"  [tts] generating {len(jobs)} clips with {max_workers} parallel worker(s)…", file=sys.stderr)

    def render_clip(index, text):
        mime, raw = synthesize(text, provider, voice)
        data_uri = f"data:{mime};base64," + base64.b64encode(raw).decode("ascii")
        return index, data_uri, len(raw)

    audio = {}
    with ThreadPoolExecutor(max_workers=max_workers, thread_name_prefix="feedback-tts") as pool:
        futures = {
            pool.submit(render_clip, index, text): index
            for index, text in jobs
        }
        for future in as_completed(futures):
            index = futures[future]
            try:
                clip_index, data_uri, byte_count = future.result()
                audio[str(clip_index)] = data_uri
                print(
                    f"  [tts] step {clip_index + 1}/{len(steps)} ok ({byte_count // 1024} KB)",
                    file=sys.stderr,
                )
            except Exception as exc:  # noqa: BLE001
                print(
                    f"  [tts] step {index + 1} failed ({exc}); falling back to browser TTS for it.",
                    file=sys.stderr,
                )

    # Completion order is nondeterministic; restore narration order for stable HTML output.
    print(f"  [tts] completed in {time.monotonic() - started:.1f}s", file=sys.stderr)
    return dict(sorted(audio.items(), key=lambda item: int(item[0])))
