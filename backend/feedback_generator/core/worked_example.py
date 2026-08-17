"""Shared worked-example fragment extraction, caching, and Version-1 HTML artifact reuse."""

import hashlib
import html as html_lib
import json
import os
import re
import sys
from pathlib import Path


WORKED_EXAMPLE_START = "<!-- shared-worked-example:start -->"
WORKED_EXAMPLE_END = "<!-- shared-worked-example:end -->"


def _worked_example_identity(question, answer, qtype, options, knowledge_points, feedback_version):
    """Compute the question-level cache identity for a worked example.

    Both OpenAI versions share one cache family ("openai-shared") so Version 1 and
    Version 2 reuse the same fixed example.

    Args:
      question: Full question stem text.
      answer: The correct answer text.
      qtype: Question type — "mcq" or "open".
      options: MCQ option texts in order, or None.
      knowledge_points: Target concepts/skills, or None.
      feedback_version: Learning-path id (e.g. "openai-four-section",
        "claude-five-section").

    Returns:
      (key, source): the sha256 hex digest used as the cache filename, and the source
      dict it was computed from (stored alongside the fragment for verification).
    """
    feedback_family = "openai-shared" if feedback_version in {
        "openai-four-section", "openai-five-section",
    } else feedback_version
    source = {
        "cache_contract": "worked-example-core-v2",
        "feedback_version": feedback_family,
        "question": str(question).strip(),
        "correct_answer": str(answer).strip(),
        "answer_type": qtype,
        "ordered_options": options or [],
        "knowledge_points": knowledge_points or [],
    }
    return hashlib.sha256(
        json.dumps(source, ensure_ascii=False, sort_keys=True).encode("utf-8")
    ).hexdigest(), source


def _worked_example_cache_path(question, answer, qtype, options, knowledge_points,
                               feedback_version, cache_dir):
    """Resolve the cache file path and identity source for a question's worked example.

    Takes the same identity parameters as _worked_example_identity plus `cache_dir`.

    Returns:
      (Path(cache_dir)/"<key>.json", source), or (None, None) when cache_dir is falsy.
    """
    if not cache_dir:
        return None, None
    key, source = _worked_example_identity(
        question, answer, qtype, options, knowledge_points, feedback_version,
    )
    return Path(cache_dir) / f"{key}.json", source


def _extract_worked_example_fragment(scene_html):
    """Extract the marker-delimited worked-example core from a Learn scene's HTML.

    Args:
      scene_html: The scene HTML (None is treated as "").

    Returns:
      The substring from WORKED_EXAMPLE_START through WORKED_EXAMPLE_END inclusive.

    Raises:
      ValueError: When either marker is missing or they appear in the wrong order.
    """
    source = str(scene_html or "")
    start = source.find(WORKED_EXAMPLE_START)
    end = source.find(WORKED_EXAMPLE_END)
    if start < 0 or end < 0 or end <= start:
        raise ValueError(
            "The Learn scene must wrap only its reusable example core with the shared-worked-example markers."
        )
    end += len(WORKED_EXAMPLE_END)
    return source[start:end]


def _balanced_html_element_end(source, opening_start, tag_name):
    """Find where the element whose opening tag starts at `opening_start` closes.

    Args:
      source: The HTML string to scan.
      opening_start: Index of the element's opening "<tag…" in `source`.
      tag_name: Tag to balance (e.g. "div"); nesting of the same tag is tracked.

    Returns:
      The index just past the matching closing tag, or None when the element never
      closes.
    """
    token_pattern = re.compile(rf"</?{re.escape(tag_name)}\b[^>]*>", re.IGNORECASE)
    depth = 0
    for match in token_pattern.finditer(source, opening_start):
        token = match.group(0)
        if token.startswith("</"):
            depth -= 1
            if depth == 0:
                return match.end()
        elif not token.rstrip().endswith("/>"):
            depth += 1
    return None


def normalize_worked_example_markup(spec, feedback_version):
    """Add cache markers around the existing worked-example focus group when omitted.

    Mutates the Learn scene's HTML in place (s3 for five-section versions, s2 otherwise):
    when the WORKED_EXAMPLE markers are absent, wraps the focus-group element that mentions
    "worked example" (or the last one when several exist) with them. A missing scene or no
    suitable focus group leaves the spec unchanged.

    Args:
      spec: The authored feedback spec whose scenes are inspected.
      feedback_version: Learning-path id, used to pick the Learn scene.

    Returns:
      The same `spec`, possibly with the Learn scene HTML rewritten.
    """
    scene_id = "s3" if feedback_version in {
        "openai-five-section", "claude-five-section",
    } else "s2"
    scene = next((item for item in spec.get("scenes", []) if item.get("id") == scene_id), None)
    if not scene:
        return spec
    source = str(scene.get("html", ""))
    if WORKED_EXAMPLE_START in source and WORKED_EXAMPLE_END in source:
        return spec
    candidates = []
    opening_pattern = re.compile(
        r"<(?P<tag>div|section|article)\b(?P<attrs>[^>]*)>", re.IGNORECASE,
    )
    for match in opening_pattern.finditer(source):
        class_match = re.search(r"\bclass\s*=\s*([\"'])(.*?)\1", match.group("attrs"), re.IGNORECASE)
        if not class_match or "focus-group" not in class_match.group(2).split():
            continue
        end = _balanced_html_element_end(source, match.start(), match.group("tag"))
        if end:
            candidates.append((match.start(), end, source[match.start():end]))
    if not candidates:
        return spec
    chosen = next(
        (candidate for candidate in candidates if "worked example" in candidate[2].lower()),
        candidates[-1] if len(candidates) >= 2 else None,
    )
    if chosen:
        start, end, fragment = chosen
        scene["html"] = (
            source[:start] + WORKED_EXAMPLE_START + fragment + WORKED_EXAMPLE_END + source[end:]
        )
    return spec


def _canonical_worked_example_core(fragment):
    """Compare fixed example math while allowing response-specific spotlight metadata.

    Args:
      fragment: A marker-delimited worked-example HTML fragment.

    Returns:
      A canonical string with data-at/data-cue-label attributes, spotlight class tokens
      (cue/focus/pending/spoken), and inter-tag whitespace removed — equal for two
      fragments exactly when their fixed setup and math steps match.
    """
    value = str(fragment)
    value = re.sub(r"\sdata-at\s*=\s*([\"']).*?\1", "", value, flags=re.IGNORECASE)
    value = re.sub(r"\sdata-cue-label\s*=\s*([\"']).*?\1", "", value, flags=re.IGNORECASE)

    def normalize_classes(match):
        quote, class_value = match.group(1), match.group(2)
        classes = [
            token for token in class_value.split()
            if token.lower() not in {"cue", "focus", "pending", "spoken"}
        ]
        return f"class={quote}{' '.join(classes)}{quote}"

    value = re.sub(
        r"class\s*=\s*([\"'])(.*?)\1", normalize_classes, value,
        flags=re.IGNORECASE | re.DOTALL,
    )
    return re.sub(r">\s+<", "><", value).strip()


def load_question_worked_example(question, answer, qtype, options, knowledge_points,
                                 feedback_version, cache_dir=None):
    """Return the fixed example core so the model can tailor explanation around it.

    Takes the same identity parameters as _worked_example_identity plus `cache_dir`.

    Returns:
      The cached marker-delimited fragment for this question/version, or "" when no
      cache_dir is given, no cache file exists, or the cached payload is invalid (an
      invalid cache also prints a warning to stderr; it never raises).
    """
    cache_path, source = _worked_example_cache_path(
        question, answer, qtype, options, knowledge_points, feedback_version, cache_dir,
    )
    if not cache_path or not cache_path.exists():
        return ""
    try:
        payload = json.loads(cache_path.read_text(encoding="utf-8"))
        if payload.get("source") != source:
            raise ValueError("Worked-example cache metadata does not match the question.")
        fragment = str(payload["fragment"])
        _extract_worked_example_fragment(fragment)
        return fragment
    except (ValueError, KeyError, json.JSONDecodeError) as exc:
        print(f"  [worked example warning] ignored invalid cache: {exc}", file=sys.stderr)
        return ""


def stabilize_question_worked_example(spec, question, answer, qtype, options,
                                      knowledge_points, feedback_version, cache_dir=None):
    """Persist only the example core; keep rule framing and narration response-specific.

    On first generation, writes the spec's worked-example fragment to the question-level
    cache (exclusive create, mode 0600, creating cache_dir if needed). On later runs — or
    when a concurrent process wins the create race — verifies that the newly generated
    fragment's canonical core matches the cached one. Progress lines go to stderr.

    Args:
      spec: The validated feedback spec whose Learn scene holds the marked fragment.
        Not mutated.
      question / answer / qtype / options / knowledge_points / feedback_version: The
        cache identity (see _worked_example_identity).
      cache_dir: Cache directory; None disables caching and returns immediately.

    Returns:
      The unchanged `spec`.

    Raises:
      ValueError: When the Learn scene is missing, its fragment lacks the markers, the
        cached fragment is unusable, or the generated example diverges from the
        cached fixed example.
    """
    if not cache_dir:
        return spec
    scene_id = "s3" if feedback_version in {
        "openai-five-section", "claude-five-section",
    } else "s2"
    scenes = spec.get("scenes", [])
    scene_index = next((i for i, scene in enumerate(scenes) if scene.get("id") == scene_id), None)
    if scene_index is None:
        raise ValueError(f"Cannot stabilize missing worked-example scene {scene_id}.")
    cache_path, source = _worked_example_cache_path(
        question, answer, qtype, options, knowledge_points, feedback_version, cache_dir,
    )
    directory = cache_path.parent
    directory.mkdir(parents=True, exist_ok=True)
    generated_fragment = _extract_worked_example_fragment(scenes[scene_index].get("html", ""))

    if cache_path.exists():
        cached_fragment = load_question_worked_example(
            question, answer, qtype, options, knowledge_points,
            feedback_version, cache_dir,
        )
        if not cached_fragment:
            raise ValueError("Worked-example cache contains no reusable fragment.")
        if _canonical_worked_example_core(generated_fragment) != _canonical_worked_example_core(
            cached_fragment
        ):
            raise ValueError(
                "The generated worked example changed its fixed setup or mathematical steps."
            )
        print(f"  [worked example] reused {cache_path.name}", file=sys.stderr)
        return spec

    payload = {
        "source": source,
        "fragment": generated_fragment,
    }
    encoded = json.dumps(payload, ensure_ascii=False, indent=2)
    try:
        fd = os.open(str(cache_path), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(encoded)
        print(f"  [worked example] fixed {cache_path.name}", file=sys.stderr)
    except FileExistsError:
        cached_fragment = load_question_worked_example(
            question, answer, qtype, options, knowledge_points,
            feedback_version, cache_dir,
        )
        if not cached_fragment:
            raise ValueError("Concurrent worked-example cache write produced invalid content.")
        if _canonical_worked_example_core(generated_fragment) != _canonical_worked_example_core(
            cached_fragment
        ):
            raise ValueError(
                "The generated worked example differs from the concurrently fixed example."
            )
        print(f"  [worked example] reused concurrently fixed {cache_path.name}", file=sys.stderr)
    return spec


def _embedded_json_constant(source, name):
    """Read one JSON-valued JavaScript constant from a generated feedback page.

    Args:
      source: The full HTML text of a generated feedback page.
      name: The constant's identifier (e.g. "STEPS", "AUDIO").

    Returns:
      The parsed JSON value of the `const <name> = …;` line.

    Raises:
      ValueError: When the constant is absent or its value is not valid JSON.
    """
    match = re.search(
        rf"^const\s+{re.escape(name)}\s*=\s*(.*);(?:\s*//.*)?$",
        source,
        flags=re.MULTILINE,
    )
    if not match:
        raise ValueError(f"Version 1 feedback is missing the {name} artifact.")
    try:
        return json.loads(match.group(1))
    except json.JSONDecodeError as exc:
        raise ValueError(f"Version 1 feedback contains invalid {name} JSON: {exc}") from exc


def _extract_generated_scenes(source):
    """Recover the four authored scenes without changing their inner HTML.

    Args:
      source: The full HTML text of a generated Version 1 feedback page.

    Returns:
      [{"id": "s1".."s4", "tag": plain-text scene tag, "html": inner scene HTML}] in order.

    Raises:
      ValueError: When a scene div never closes, lacks its scene tag, or the page does not
        contain exactly s1-s4 in order.
    """
    opening = re.compile(r'<div class="scene" data-scene="(s[1-4])">')
    div_token = re.compile(r"<div\b[^>]*>|</div\s*>", flags=re.IGNORECASE)
    scenes = []
    for match in opening.finditer(source):
        content_start = match.end()
        depth = 1
        content_end = None
        for token in div_token.finditer(source, content_start):
            if token.group(0).lower().startswith("</div"):
                depth -= 1
                if depth == 0:
                    content_end = token.start()
                    break
            else:
                depth += 1
        if content_end is None:
            raise ValueError(f"Version 1 scene {match.group(1)} is not closed.")
        inner = source[content_start:content_end]
        tag_match = re.match(
            r'\s*<div class="scene-tag">(.*?)</div>', inner,
            flags=re.IGNORECASE | re.DOTALL,
        )
        if not tag_match:
            raise ValueError(f"Version 1 scene {match.group(1)} has no scene tag.")
        scenes.append({
            "id": match.group(1),
            "tag": html_lib.unescape(re.sub(r"<[^>]+>", "", tag_match.group(1))).strip(),
            "html": inner[tag_match.end():],
        })
    if [scene["id"] for scene in scenes] != ["s1", "s2", "s3", "s4"]:
        raise ValueError("Version 1 feedback must contain authored scenes s1 through s4 in order.")
    return scenes


def load_version_one_html_artifacts(path):
    """Recover the authored Version 1 spec and audio so Version 2 can reuse them.

    Args:
      path: Path to an existing generated Version 1 feedback HTML file.

    Returns:
      (spec, audio): a four-section spec dict rebuilt from the page's scenes and embedded
      STEPS/GRAPH/WIDGET/RETRY/GATE_LAST/FEEDBACK_MODEL constants (concepts come back
      empty), and the embedded AUDIO map {step_index_str: data_url}.

    Raises:
      ValueError: When a required artifact is missing/invalid, the steps are not s1-s4,
        both or neither visual engine is enabled, or the retry checkpoint is empty.
    """
    source = Path(path).read_text(encoding="utf-8")
    title_match = re.search(r"<title>(.*?)</title>", source, flags=re.IGNORECASE | re.DOTALL)
    spec = {
        "title": html_lib.unescape(title_match.group(1)).strip() if title_match else "Feedback",
        "scenes": _extract_generated_scenes(source),
        "steps": _embedded_json_constant(source, "STEPS"),
        "graph": _embedded_json_constant(source, "GRAPH"),
        "widget": _embedded_json_constant(source, "WIDGET"),
        "retry": _embedded_json_constant(source, "RETRY"),
        "concepts": [],
        "gateLastStep": bool(_embedded_json_constant(source, "GATE_LAST")),
        "_feedback_model": _embedded_json_constant(source, "FEEDBACK_MODEL"),
    }
    audio = _embedded_json_constant(source, "AUDIO")
    if [step.get("scene") for step in spec["steps"]] != ["s1", "s2", "s3", "s4"]:
        raise ValueError("Version 1 feedback must contain matched narration steps s1 through s4.")
    if bool(spec["graph"].get("enabled")) == bool(spec["widget"].get("enabled")):
        raise ValueError("Version 1 feedback must retain exactly one visual engine.")
    if not str(spec["retry"].get("prompt", "")).strip():
        raise ValueError("Version 1 feedback is missing its retry checkpoint.")
    if not isinstance(audio, dict):
        raise ValueError("Version 1 AUDIO artifact must be an object.")
    return spec, audio


def remap_version_one_audio_for_version_two(version_one_audio):
    """Shift Version 1 clips around the new Section 2 slot.

    Args:
      version_one_audio: Version 1 audio map {step_index_str: data_url}.

    Returns:
      New map with index 0 kept and every later index shifted up by one (index 1 is left
      free for the inserted Section 2 narration); non-numeric keys are dropped.
    """
    remapped = {}
    for key, value in version_one_audio.items():
        try:
            old_index = int(key)
        except (TypeError, ValueError):
            continue
        remapped[str(old_index if old_index == 0 else old_index + 1)] = value
    return remapped
