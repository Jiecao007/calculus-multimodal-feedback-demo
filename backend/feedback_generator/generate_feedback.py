#!/usr/bin/env python3
"""
generate_feedback.py
====================
Given ANY question (with its correct answer) + a student's response, generate a
self-contained interactive "video" feedback page (HTML) in the same pattern as
mcq_example.html / open_example_1inf.html:

  • OpenAI GPT-5.5 or Claude authors a provider-specific structured feedback spec.
  • A large-model TTS (OpenAI gpt-4o-mini-tts by default, or Gemini) narrates each
    step; the audio is embedded as base64 so the output HTML is fully standalone.
  • feedback_template.html is filled in and written to the output path.

Usage
-----
    export OPENAI_API_KEY=...              # required for authoring (and optional TTS)
    #   or: export GEMINI_API_KEY=... and TTS_PROVIDER=gemini
    #   or: TTS_PROVIDER=none  (skip audio; page falls back to browser TTS)

    python feedback_generator/generate_feedback.py \
        --question  "As x -> 1+, the limit lim (x-1)^(x-1) takes the form 0^0... The next step is to ___" \
        --answer    "Take the natural log of both sides to turn the power into a product." \
        --response  "Use L'Hopital's rule with f(x)=x-1 and g(x)=x-1." \
        --type      mcq \
        --options   "use L'Hopital's rule with f=g=x-1" "substitute x=1 and evaluate" "take ln of both sides" \
        --out       feedback_out.html

You can also `from generate_feedback import generate; generate(...)`.
"""

import argparse
import json
import os
import sys
import time
from pathlib import Path

from core.config import ANTHROPIC_MODEL, MODEL, PROJECT_ROOT, load_cli_images, load_dotenv
from core.validation import (
    normalize_claude_feedback,
    normalize_claude_scene_atoms,
    normalize_retry_feedback,
    validate_claude_spec,
    validate_openai_five_section_spec,
    validate_spec,
)
from core.worked_example import (
    load_question_worked_example,
    load_version_one_html_artifacts,
    normalize_worked_example_markup,
    remap_version_one_audio_for_version_two,
    stabilize_question_worked_example,
)
from core.assembly import (
    _normalize_key_concepts,
    assemble,
    assemble_claude,
    assemble_correct_player,
    assemble_openai_five_section,
)
from core.tts import build_audio_map, pick_provider
from core.authoring_openai import (
    _retry_question_context,
    author_correct_feedback_openai,
    author_openai_immediate_correction,
    author_spec_openai,
    author_spec_openai_five_section,
    derive_openai_five_section_spec,
)
from core.authoring_multiagent import author_spec_multiagent
from core.authoring_claude import author_spec


# ======================================================================================
# 4. Public entry point
# ======================================================================================

def generate(question, answer, response, qtype="mcq", options=None, out="feedback_out.html",
             tts_provider=None, tts_voice=None,
             llm="openai", llm_model=None, llm_base_url=None, llm_api_key=None,
             knowledge_points=None, images=None, include_transfer_practice=False,
             current_unit="", teaching_trajectory=None, correct_response=False,
             feedback_version="openai-four-section", worked_example_cache_dir=None,
             version_one_html=None, multi_agent_config=None):
    """Author, validate, narrate, and write one complete standalone feedback HTML page.

    Routes to the selected authoring pipeline (multi-agent, correct-response compact, OpenAI
    four-/five-section, or Claude five-section), normalizes and validates the resulting spec,
    synthesizes narration audio, and writes the assembled player HTML to `out`. Side effects:
    calls paid LLM and TTS APIs, prints progress to stderr, writes `out`, may write/read the
    worked-example cache, and honors FEEDBACK_SPEC_DUMP_PATH / FEEDBACK_META_DUMP_PATH env
    vars (multi-agent runs always dump their last spec under output/ when unset).

    Args:
      question: Full question stem (with its setup).
      answer: The correct answer / intended next step.
      response: The student's response text.
      qtype: "mcq" or "open". Default "mcq".
      options: MCQ option texts in order, or None for open response.
      out: Output HTML path. Default "feedback_out.html".
      tts_provider: "openai", "gemini", or "none"; None auto-picks from the environment.
      tts_voice: Provider voice name, or None for the provider default.
      llm: Spec author — "openai" (default) or "anthropic".
      llm_model: Model id override, or None for the provider default.
      llm_base_url: OpenAI-compatible base URL, or None for the official endpoint.
      llm_api_key: API key for the authoring provider, or None for SDK env defaults.
      knowledge_points: Target concepts/skills, or None.
      images: [{"field", "label", "data_url"}] source images, or None.
      include_transfer_practice: Include the optional transfer item (four-section only).
      current_unit: Unit the learner is currently studying.
      teaching_trajectory: Ordered course units, or None.
      correct_response: Author the compact correct-response page instead (OpenAI path only).
      feedback_version: "openai-four-section" (default), "openai-five-section",
        "claude-five-section" (implied by llm="anthropic"), or "multi-agent".
      worked_example_cache_dir: Question-level cache dir keeping one worked example across
        answer options, or None to disable.
      version_one_html: Existing Version 1 HTML whose spec and audio are reused when
        generating OpenAI Version 2, or None to author from scratch.
      multi_agent_config: Required for feedback_version="multi-agent": {"stage1": stage,
        "stage2": stage, "judge": stage, "pattern": "single"|"best-of-n", "stage1_n": int}
        where each stage is {provider, model, base_url, api_key}.

    Returns:
      The `out` path that was written.

    Raises:
      ValueError: When multi-agent config is missing, correct_response is requested on a
        non-OpenAI path, or the authored spec fails validation.
    """
    provider = tts_provider or pick_provider()
    reused_version_one_audio = None

    if feedback_version == "multi-agent" and not correct_response:
        if not multi_agent_config:
            raise ValueError("Multi-agent feedback requires stage configuration.")
        stage1 = multi_agent_config["stage1"]
        stage2 = multi_agent_config["stage2"]
        pattern = multi_agent_config.get("pattern", "single")
        print("• Authoring multi-agent feedback "
              "(Stage 1 diagnosis + Stage 2 four-agent fan-out)…", file=sys.stderr)
        spec = author_spec_multiagent(
            question, answer, response, qtype, options,
            stage1=stage1, stage2=stage2, judge=multi_agent_config["judge"],
            pattern=pattern, stage1_n=multi_agent_config.get("stage1_n", 3),
            knowledge_points=knowledge_points, images=images,
            include_transfer_practice=include_transfer_practice,
            current_unit=current_unit, teaching_trajectory=teaching_trajectory,
            shared_worked_example="",
        )
        _normalize_key_concepts(spec, knowledge_points)
        normalize_retry_feedback(spec)
        normalize_worked_example_markup(spec, "openai-four-section")
        validate_spec(spec, include_transfer_practice)
        spec["_feedback_model"] = {
            "provider": "multi-agent",
            "pattern": pattern,
            "stage1_provider": stage1["provider"],
            "stage1_model": stage1["model"] or (
                ANTHROPIC_MODEL if stage1["provider"] == "anthropic" else MODEL),
            "stage2_provider": stage2["provider"],
            "stage2_model": stage2["model"] or (
                ANTHROPIC_MODEL if stage2["provider"] == "anthropic" else MODEL),
        }
        spec_dump_path = os.environ.get("FEEDBACK_SPEC_DUMP_PATH")
        if not spec_dump_path:
            # Always keep the last multi-agent spec on disk: when a card misbehaves in the
            # browser (blank scene, dead widget) this is the artifact to inspect.
            debug_dir = Path(__file__).resolve().parent / "output"
            debug_dir.mkdir(parents=True, exist_ok=True)
            spec_dump_path = str(debug_dir / "multiagent_last_spec.json")
        Path(spec_dump_path).write_text(
            json.dumps(spec, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"• Generating narration audio (provider: {provider})…", file=sys.stderr)
        audio_started = time.monotonic()
        audio = build_audio_map(spec["steps"], provider, tts_voice)
        meta = spec.get("_multiagent_meta") or {}
        meta["audio_ms"] = round((time.monotonic() - audio_started) * 1000.0)
        meta["total_ms"] = (
            meta.get("stage1", {}).get("ms", 0)
            + meta.get("stage2", {}).get("ms", 0)
            + meta["audio_ms"]
        )
        # Sidecar the timing + blueprint so the Node bridge can attach it to the feedback the
        # comparison UI receives (the HTML player itself is unchanged).
        meta_dump_path = os.environ.get("FEEDBACK_META_DUMP_PATH")
        if meta_dump_path and meta:
            Path(meta_dump_path).write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
        Path(out).write_text(assemble(spec, audio), encoding="utf-8")
        print(f"✓ Wrote multi-agent feedback to {out}  "
              f"({len(spec['steps'])} steps, {len(audio)} audio clips embedded)", file=sys.stderr)
        return out

    if correct_response:
        if llm != "openai":
            raise ValueError("Correct-response compact feedback requires the OpenAI-compatible path.")
        model = os.environ.get("CORRECT_FEEDBACK_MODEL", "gpt-5.5")
        endpoint = llm_base_url or "OpenAI"
        print(f"• Authoring one-section correct-response feedback with {model} (via {endpoint})…", file=sys.stderr)
        spec = author_correct_feedback_openai(
            question, answer, response, qtype, options, llm_base_url, llm_api_key,
            model, knowledge_points, images, current_unit, teaching_trajectory
        )
        steps = [{"scene": "s1", "text": spec["narration"]}]
        audio = build_audio_map(steps, provider, tts_voice)
        Path(out).write_text(assemble_correct_player(spec, audio), encoding="utf-8")
        print(f"✓ Wrote one-section correct-response feedback to {out}", file=sys.stderr)
        return out

    worked_example_version = feedback_version if llm == "openai" else "claude-five-section"
    shared_worked_example = load_question_worked_example(
        question, answer, qtype, options, knowledge_points,
        worked_example_version, worked_example_cache_dir,
    )

    if llm == "openai":
        model = llm_model or MODEL
        endpoint = llm_base_url or "OpenAI"
        if feedback_version == "openai-five-section":
            if version_one_html:
                print(
                    f"• Reusing Version 1 and authoring only Version 2 Section 2 "
                    f"with {model} (via {endpoint})…",
                    file=sys.stderr,
                )
                version_one, reused_version_one_audio = load_version_one_html_artifacts(
                    version_one_html
                )
                immediate = author_openai_immediate_correction(
                    version_one, question, answer, response, qtype, options,
                    llm_base_url, llm_api_key, model, knowledge_points, images,
                    current_unit, teaching_trajectory, shared_worked_example,
                )
                spec = derive_openai_five_section_spec(
                    version_one, immediate, response,
                    _retry_question_context(question, options),
                )
            else:
                print(f"• Authoring OpenAI Version 2 five-section spec with {model} (via {endpoint})…", file=sys.stderr)
                spec = author_spec_openai_five_section(
                    question, answer, response, qtype, options, llm_base_url,
                    llm_api_key, model, knowledge_points, images,
                    current_unit, teaching_trajectory, shared_worked_example,
                )
        else:
            print(f"• Authoring OpenAI Version 1 four-section spec with {model} (via {endpoint})…", file=sys.stderr)
            spec = author_spec_openai(
                question, answer, response, qtype, options, llm_base_url,
                llm_api_key, model, knowledge_points, images,
                include_transfer_practice, current_unit, teaching_trajectory,
                shared_worked_example=shared_worked_example,
            )
            _normalize_key_concepts(spec, knowledge_points)
            normalize_retry_feedback(spec)
        normalize_worked_example_markup(spec, feedback_version)
        if feedback_version == "openai-five-section":
            validate_openai_five_section_spec(spec, response)
        else:
            validate_spec(spec, include_transfer_practice)
        stabilize_question_worked_example(
            spec, question, answer, qtype, options, knowledge_points,
            feedback_version, worked_example_cache_dir,
        )
        spec["_feedback_model"] = {"provider": "openai", "model": model}
        if feedback_version == "openai-five-section":
            validate_openai_five_section_spec(spec, response)
        else:
            validate_spec(spec, include_transfer_practice)
        if reused_version_one_audio is not None:
            print(
                f"• Reusing Version 1 narration audio; generating Section 2 only "
                f"(provider: {provider})…",
                file=sys.stderr,
            )
            audio = remap_version_one_audio_for_version_two(reused_version_one_audio)
            immediate_audio = build_audio_map([spec["steps"][1]], provider, tts_voice)
            if immediate_audio.get("0"):
                audio["1"] = immediate_audio["0"]
            audio = dict(sorted(audio.items(), key=lambda item: int(item[0])))
        else:
            print(f"• Generating narration audio (provider: {provider})…", file=sys.stderr)
            audio = build_audio_map(spec["steps"], provider, tts_voice)
    else:
        print("• Authoring five-section feedback spec with Anthropic…", file=sys.stderr)
        spec = author_spec(
            question, answer, response, qtype, options, knowledge_points,
            include_transfer_practice, current_unit, teaching_trajectory,
            model=llm_model, api_key=llm_api_key, base_url=llm_base_url, images=images,
            shared_worked_example=shared_worked_example,
        )
        # Source fidelity is enforced by the application, not delegated to the model. Claude
        # authors the readable HTML rendering; the immutable source string is injected verbatim.
        spec["student_response_text"] = response
        if spec.get("scenes"):
            # The host owns the Section 1 chrome and response card. Keeping model-authored HTML
            # out of this scene prevents accidental answer leakage around the custom widget.
            spec["scenes"][0]["html"] = '<div id="widgetMount" class="widget-mount"></div>'
        # Normalize and validate before TTS so the embedded Section 1 audio speaks the same
        # fixed, non-revealing exploration cue that the player displays.
        normalize_claude_feedback(spec)
        normalize_claude_scene_atoms(spec)
        normalize_worked_example_markup(spec, "claude-five-section")
        validate_claude_spec(spec, response, answer)
        stabilize_question_worked_example(
            spec, question, answer, qtype, options, knowledge_points,
            "claude-five-section", worked_example_cache_dir,
        )
        validate_claude_spec(spec, response, answer)
        spec["_feedback_model"] = {
            "provider": "anthropic", "model": llm_model or ANTHROPIC_MODEL,
        }
        print(f"• Generating narration audio (provider: {provider})…", file=sys.stderr)
        audio = build_audio_map(spec["steps"], provider, tts_voice)
    spec_dump_path = os.environ.get("FEEDBACK_SPEC_DUMP_PATH")
    if spec_dump_path:
        Path(spec_dump_path).write_text(
            json.dumps(spec, ensure_ascii=False, indent=2), encoding="utf-8"
        )
    if llm == "openai":
        html = assemble_openai_five_section(spec, audio) \
            if feedback_version == "openai-five-section" else assemble(spec, audio)
    else:
        html = assemble_claude(spec, audio)
    Path(out).write_text(html, encoding="utf-8")
    print(f"✓ Wrote {out}  ({len(spec['steps'])} steps, {len(audio)} audio clips embedded)", file=sys.stderr)
    return out


def main():
    """CLI entry point: parse arguments, resolve credentials from .env/environment, run generate().

    Inputs come from argv (see the argparse definitions below); .env files at the project root
    and one level above are merged into os.environ as fallbacks. For --feedback-version
    multi-agent, builds the per-stage {provider, model, base_url, api_key} config from the
    --stage1-*/--stage2-*/--judge-* flags. Writes the generated page to --out; exits nonzero
    on any generation error. Returns None.
    """
    ap = argparse.ArgumentParser(description="Generate an interactive feedback video (HTML) for a question + student answer.")
    ap.add_argument("--question", required=True, help="The full question stem (with its setup).")
    ap.add_argument("--answer", required=True, help="The correct answer / the intended next step.")
    ap.add_argument("--response", required=True, help="The student's (wrong) response.")
    ap.add_argument("--knowledge-points", nargs="*", default=None,
                    help="Target concepts/skills the feedback should teach.")
    ap.add_argument("--current-unit", default="",
                    help="The unit the learner is currently studying.")
    ap.add_argument("--teaching-trajectory", nargs="*", default=None,
                    help="Ordered course units/topics, earliest first.")
    ap.add_argument("--type", default="mcq", choices=["mcq", "open"], help="Question type.")
    ap.add_argument("--options", nargs="*", default=None, help="MCQ option texts in order (omit for open response).")
    ap.add_argument("--images-json", default=None,
                    help="Server-created JSON manifest of labeled base64 source images.")
    ap.add_argument("--out", default="feedback_out.html", help="Output HTML path.")
    ap.add_argument("--tts", default=None, choices=["openai", "gemini", "none"], help="Override TTS provider.")
    ap.add_argument("--voice", default=None, help="TTS voice name (openai: alloy/echo/… ; gemini: Puck/Charon/…).")
    ap.add_argument("--llm", default="openai", choices=["anthropic", "openai"],
                    help="Spec author. Default: OpenAI GPT-5.5.")
    ap.add_argument("--llm-model", default=None, help="Model id. Default: gpt-5.5.")
    ap.add_argument("--llm-base-url", default=None,
                    help="Optional OpenAI-compatible base URL (else official OpenAI endpoint).")
    ap.add_argument("--transfer-practice", action="store_true", help=argparse.SUPPRESS)
    ap.add_argument("--correct-response", action="store_true",
                    help="Generate congratulations plus one visually supported worked example.")
    ap.add_argument("--feedback-version", default="openai-four-section",
                    choices=["openai-four-section", "openai-five-section", "claude-five-section",
                             "multi-agent"],
                    help="Learning-path implementation to render.")
    ap.add_argument("--worked-example-cache-dir", default=None,
                    help="Question-level cache used to keep one worked example across answer options.")
    ap.add_argument("--version-one-html", default=None,
                    help="Existing Version 1 HTML to reuse when generating OpenAI Version 2.")
    # Multi-agent per-stage overrides (only read when --feedback-version multi-agent).
    ap.add_argument("--stage1-llm", default=None, choices=["anthropic", "openai"],
                    help="Multi-agent Stage 1 (diagnosis) provider. Default: --llm.")
    ap.add_argument("--stage1-model", default=None, help="Multi-agent Stage 1 model id.")
    ap.add_argument("--stage2-llm", default=None, choices=["anthropic", "openai"],
                    help="Multi-agent Stage 2 (section fan-out) provider. Default: --llm.")
    ap.add_argument("--stage2-model", default=None, help="Multi-agent Stage 2 model id.")
    ap.add_argument("--stage1-pattern", default="single", choices=["single", "best-of-n"],
                    help="Multi-agent Stage 1 pattern: single strong call or Best-of-N + Judge.")
    ap.add_argument("--stage1-n", type=int, default=3, help="Best-of-N generator count (>=2).")
    ap.add_argument("--judge-llm", default=None, choices=["anthropic", "openai"],
                    help="Best-of-N judge provider. Default: Stage 1 provider.")
    ap.add_argument("--judge-model", default=None, help="Best-of-N judge model id.")
    args = ap.parse_args()

    env = load_dotenv(PROJECT_ROOT / ".env")
    # The repo-level .env lives one directory above backend/; merge it as a fallback.
    for key, value in load_dotenv(PROJECT_ROOT.parent / ".env").items():
        env.setdefault(key, value)
    if args.llm == "anthropic":
        api_key = (
            env.get("ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_API_KEY")
            or env.get("CLAUDE_API_KEY") or os.environ.get("CLAUDE_API_KEY")
        )
        base_url = args.llm_base_url or env.get("ANTHROPIC_BASE_URL") or os.environ.get("ANTHROPIC_BASE_URL")
    else:
        official_key = env.get("OPENAI_API_KEY") or os.environ.get("OPENAI_API_KEY")
        if official_key:
            api_key = official_key
            base_url = args.llm_base_url or env.get("OPENAI_BASE_URL") or os.environ.get("OPENAI_BASE_URL")
        else:
            api_key = env.get("api_key") or os.environ.get("api_key")
            base_url = args.llm_base_url or env.get("api_base") or os.environ.get("api_base")
            if api_key and not os.environ.get("api_key"):
                os.environ["api_key"] = api_key
            if base_url and not os.environ.get("api_base"):
                os.environ["api_base"] = base_url
    for k in ("GEMINI_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL"):
        if env.get(k) and not os.environ.get(k):
            os.environ[k] = env[k]

    def resolve_provider_credentials(provider):
        """Return (api_key, base_url) for a stage's provider from .env/environment."""
        if provider == "anthropic":
            key = (env.get("ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_API_KEY")
                   or env.get("CLAUDE_API_KEY") or os.environ.get("CLAUDE_API_KEY"))
            return key, (env.get("ANTHROPIC_BASE_URL") or os.environ.get("ANTHROPIC_BASE_URL"))
        official = env.get("OPENAI_API_KEY") or os.environ.get("OPENAI_API_KEY")
        if official:
            return official, (env.get("OPENAI_BASE_URL") or os.environ.get("OPENAI_BASE_URL"))
        return (env.get("api_key") or os.environ.get("api_key"),
                env.get("api_base") or os.environ.get("api_base"))

    multi_agent_config = None
    if args.feedback_version == "multi-agent":
        stage1_provider = args.stage1_llm or args.llm
        stage2_provider = args.stage2_llm or args.llm
        judge_provider = args.judge_llm or stage1_provider
        stage1_key, stage1_url = resolve_provider_credentials(stage1_provider)
        stage2_key, stage2_url = resolve_provider_credentials(stage2_provider)
        judge_key, judge_url = resolve_provider_credentials(judge_provider)
        multi_agent_config = {
            "stage1": {"provider": stage1_provider, "model": args.stage1_model,
                       "base_url": stage1_url, "api_key": stage1_key},
            "stage2": {"provider": stage2_provider, "model": args.stage2_model,
                       "base_url": stage2_url, "api_key": stage2_key},
            "judge": {"provider": judge_provider,
                      "model": args.judge_model or args.stage1_model,
                      "base_url": judge_url, "api_key": judge_key},
            "pattern": args.stage1_pattern,
            "stage1_n": args.stage1_n,
        }

    images = load_cli_images(args.images_json)
    generate(question=args.question, answer=args.answer, response=args.response,
             qtype=args.type, options=args.options, out=args.out,
             tts_provider=args.tts, tts_voice=args.voice, llm=args.llm,
             llm_model=args.llm_model, llm_base_url=base_url, llm_api_key=api_key,
             knowledge_points=args.knowledge_points,
             images=images,
             include_transfer_practice=args.transfer_practice,
             current_unit=args.current_unit,
             teaching_trajectory=args.teaching_trajectory,
             correct_response=args.correct_response,
             feedback_version=args.feedback_version,
             worked_example_cache_dir=args.worked_example_cache_dir,
             version_one_html=args.version_one_html,
             multi_agent_config=multi_agent_config)

if __name__ == "__main__":
    main()
