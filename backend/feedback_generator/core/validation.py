"""Spec validators and normalizers shared by every authoring pipeline."""

import html as html_lib
import os
import re
import sys

from core.worked_example import _extract_worked_example_fragment


def _insert_new_example_phrase(narration):
    """Insert the mandatory S2 transition sentence before the sentence that introduces the
    worked example; returns '' when no safe insertion point exists.

    Args:
      narration: The S2 narration text to repair.

    Returns:
      The narration with "Let's look at a new example." inserted before the first
      non-leading sentence containing an example cue word, or "" when the narration has
      fewer than two sentences or no cue sentence.
    """
    sentences = re.split(r"(?<=[.!?])\s+", narration.strip())
    if len(sentences) < 2:
        return ""
    cue = re.compile(r"\b(example|consider|suppose|imagine|instead|now try|watch)\b",
                     re.IGNORECASE)
    for index, sentence in enumerate(sentences):
        if index and cue.search(sentence):
            sentences.insert(index, "Let's look at a new example.")
            return " ".join(sentences)
    return ""


def _validate_core_blueprint(core):
    """Validate and normalize a Stage 1 core blueprint before the fast workers consume it.

    Beyond checking, this MUTATES `core` in place: it fills a missing title, prefixes the
    canonical retry-feedback verdicts (via normalize_retry_feedback), forces the fixed S3
    narration opener, and mechanically inserts the mandatory S2 transition sentence when a
    safe insertion point exists.

    Args:
      core: Blueprint dict with scenes (s1-s4, each with narration), visual_plan, retry,
        retry_question, reveal_answer, concepts, and title.

    Returns:
      The same `core` dict, normalized.

    Raises:
      ValueError: When scenes/visual_plan/retry are malformed, the visual is assigned to
        the wrong scene or role, required diagnostic fields are missing, concepts are
        not 1-3 labeled objects, or the S2 narration lacks the mandatory transition
        sentence / minimum length after repair.
    """
    if not isinstance(core, dict):
        raise ValueError("The core blueprint must be a JSON object.")
    scenes = core.get("scenes", [])
    if not isinstance(scenes, list) or not all(isinstance(s, dict) for s in scenes):
        raise ValueError("The core blueprint's scenes must be an array of scene objects.")
    ids = [scene.get("id") for scene in scenes]
    if ids != ["s1", "s2", "s3", "s4"]:
        raise ValueError("The high-reasoning blueprint must contain scenes s1-s4 in order.")
    if any(not scene.get("narration", "").strip() for scene in scenes):
        raise ValueError("Every core scene must include narration.")
    visual = core.get("visual_plan", {})
    if not isinstance(visual, dict):
        raise ValueError("The core blueprint's visual_plan must be an object, not text.")
    if visual.get("scene") not in ("s1", "s2", "s4"):
        raise ValueError("The core visual must be assigned to s1, s2, or the gated s4 Reveal.")
    if visual.get("scene") == "s1" and visual.get("role") != "diagnostic":
        raise ValueError("An S1 visual must diagnose the student's exact response.")
    if visual.get("scene") == "s1":
        for field in (
            "student_response_semantics",
            "student_response_visual_anchor",
            "comparison_evidence",
        ):
            if not visual.get(field, "").strip():
                raise ValueError(
                    f"An S1 diagnostic blueprint must specify {field.replace('_', ' ')}."
                )
    if visual.get("scene") == "s2" and visual.get("role") != "worked_example":
        raise ValueError("An S2 visual must support the changed-surface worked example.")
    if visual.get("scene") == "s4" and visual.get("role") != "reveal":
        raise ValueError("A Reveal visual must have a reveal teaching role.")
    if not core.get("retry_question", "").strip() or not core.get("reveal_answer", "").strip():
        raise ValueError("The core blueprint must connect one retry question to one Reveal answer.")
    retry = core.get("retry", {})
    if not isinstance(retry, dict):
        raise ValueError("The core blueprint's retry must be an object, not text.")
    if not retry.get("canonical_answer", "").strip():
        raise ValueError("The core blueprint must include answer-checking data for Section 3.")
    # Cover every field the deterministic assembly touches: Claude tool inputs are not
    # strictly schema-enforced, so a "valid" blueprint can still omit required keys.
    if not str(core.get("title", "")).strip():
        core["title"] = "Feedback on your response"
    concepts = core.get("concepts")
    if (not isinstance(concepts, list) or not 1 <= len(concepts) <= 3
            or not all(isinstance(c, dict) and str(c.get("label", "")).strip()
                       and str(c.get("body_html", "")).strip() for c in concepts)):
        raise ValueError(
            "The core blueprint must include 1-3 concepts, each an object with label and body_html."
        )
    # validate_spec demands fixed openers on the retry feedback strings and the S3 narration;
    # these are pure formatting, so normalize them here instead of burning an LLM retry.
    normalize_retry_feedback(core)
    s3_opener = "Let's go back to the problem you were working on."
    for scene in scenes:
        if scene.get("id") == "s3":
            narration = str(scene.get("narration", "")).strip()
            if not narration.replace("’", "'").lower().startswith(s3_opener.lower()):
                scene["narration"] = f"{s3_opener} {narration}"
    s2_narration = next(
        (str(s.get("narration", "")) for s in scenes if s.get("id") == "s2"), ""
    ).replace("’", "'")
    if "let's look at a new example." not in s2_narration.lower():
        # Try a mechanical repair first: slot the mandatory transition sentence right before
        # the sentence that introduces the example. Only if no safe spot exists do we reject.
        for scene in scenes:
            if scene.get("id") == "s2":
                repaired = _insert_new_example_phrase(str(scene.get("narration", "")))
                if repaired:
                    scene["narration"] = repaired
                    s2_narration = repaired.replace("’", "'")
    if "let's look at a new example." not in s2_narration.lower():
        raise ValueError("S2 narration must say exactly: Let's look at a new example.")
    if len(s2_narration.split()) < 26:
        raise ValueError(
            "S2 narration must explain the general rule (at least 26 words) before its worked example."
        )
    return core


def _disabled_graph():
    """Return the disabled-graph config dict expected by the player template."""
    return {
        "enabled": False, "scene": "", "fn": "1", "xLabel": "x",
        "xMin": 0, "xMax": 1, "yScale": "linear", "yMin": 0, "yMax": 1,
        "logYMax": 6.6, "wrongValue": 0, "wrongLabel": "", "realLabel": "",
        "hasTrueLimit": False, "trueLimitValue": 0, "trueLimitLabel": "",
        "sweepFrom": 0, "sweepTo": 1,
    }


def _disabled_widget():
    """Return the disabled-widget config dict expected by the player template."""
    return {"enabled": False, "scene": "", "js": ""}


def _disabled_transfer():
    """Return the disabled-transfer config dict expected by the player template."""
    return {
        "enabled": False, "question_html": "", "answer_kind": "text",
        "accepted_answers": [], "canonical_answer": "", "numeric_answer": 0,
        "numeric_tolerance": 0, "placeholder": "", "correct_feedback": "",
        "incorrect_feedback": "", "knowledge_reminder": "",
    }


def _normalize_presentation(core, presentation):
    """Merge the fast-worker presentation with the core blueprint's plan into player shape.

    Replaces the visual-hosting scene's HTML with the fixed graphMount/widgetMount
    placeholder, enables exactly the planned engine (pointing it at the planned scene), and
    substitutes the disabled default for the other engine.

    Args:
      core: Validated core blueprint; its scenes (id/tag) and visual_plan {scene, engine}
        are authoritative.
      presentation: Fast-worker output with scenes ([{id, html}] for s1-s4) and a graph
        or widget config.

    Returns:
      {"scenes": [{id, tag, html}], "graph": dict, "widget": dict} ready for assembly.

    Raises:
      ValueError: When the rendered scenes are not exactly s1-s4, a non-visual scene is
        empty, the graph lacks a function, or the widget lacks JavaScript.
    """
    rendered = presentation.get("scenes", [])
    by_id = {scene.get("id"): scene for scene in rendered}
    if len(rendered) != 4 or set(by_id) != {"s1", "s2", "s3", "s4"}:
        raise ValueError("The fast presentation must render exactly one scene for each of s1-s4.")

    visual_plan = core["visual_plan"]
    visual_scene = visual_plan["scene"]
    engine = visual_plan["engine"]
    scenes = []
    for planned in core["scenes"]:
        scene_id = planned["id"]
        rendered_html = by_id[scene_id].get("html", "").strip()
        if scene_id == visual_scene:
            rendered_html = (
                '<div id="graphMount" class="gap-graph"></div>' if engine == "graph"
                else '<div id="widgetMount" class="widget-mount"></div>'
            )
        if not rendered_html:
            raise ValueError(f"Fast presentation scene {scene_id} is empty.")
        scenes.append({"id": scene_id, "tag": planned["tag"], "html": rendered_html})

    if engine == "graph":
        graph = dict(presentation.get("graph", {}))
        graph["enabled"] = True
        graph["scene"] = visual_scene
        widget = _disabled_widget()
        if not graph.get("fn", "").strip():
            raise ValueError("The graph renderer did not supply a real function.")
    else:
        widget = dict(presentation.get("widget", {}))
        widget["enabled"] = True
        widget["scene"] = visual_scene
        graph = _disabled_graph()
        if not widget.get("js", "").strip():
            raise ValueError("The widget renderer did not supply JavaScript.")
    return {"scenes": scenes, "graph": graph, "widget": widget}


def _validate_transfer(transfer, requested):
    """Validate the optional transfer-practice item, or return the disabled default.

    Args:
      transfer: Fast-worker transfer dict (question_html, canonical_answer, feedback…).
      requested: Whether transfer practice was requested; falsy returns the disabled
        config immediately.

    Returns:
      A copy of `transfer` with enabled=True, or the disabled-transfer default.

    Raises:
      ValueError: When the question or canonical answer is empty, or correct_feedback
        does not begin with "You got it".
    """
    if not requested:
        return _disabled_transfer()
    transfer = dict(transfer)
    transfer["enabled"] = True
    if not transfer.get("question_html", "").strip():
        raise ValueError("The fast transfer worker returned an empty question.")
    if not transfer.get("canonical_answer", "").strip():
        raise ValueError("The fast transfer worker returned no canonical answer.")
    if not transfer.get("correct_feedback", "").lstrip().lower().startswith("you got it"):
        raise ValueError("Fast transfer feedback must begin with 'You got it.'")
    return transfer


def _visible_words(value):
    """Return the lowercase visible words of an HTML string, tags stripped."""
    plain = html_lib.unescape(re.sub(r"<[^>]+>", " ", str(value))).lower()
    return re.findall(r"[a-z0-9]+(?:'[a-z]+)?", plain)


def validate_immediate_correction_cue(immediate, question):
    """Reject Section 2 cues that re-ask the already-visible question.

    Args:
      immediate: Immediate-correction dict; only its "prompt_html" is inspected.
      question: The original question stem, used to measure token overlap with the cue.

    Returns:
      The unchanged `immediate` dict when the cue passes.

    Raises:
      ValueError: When the cue is empty, recreates the original question or a new blank,
        fails to invite a retry with revised reasoning, or overlaps the question's
        wording too heavily (>55% of its content tokens).
    """
    prompt_html = str(immediate.get("prompt_html", "")).strip()
    prompt_text = " ".join(_visible_words(prompt_html))
    if not prompt_text:
        raise ValueError("Immediate-correction cue is empty.")
    if re.search(r"\b(?:blank|fill in|complete the sentence|original question)\b", prompt_text):
        raise ValueError("Immediate-correction cue must not recreate the original question.")
    if re.search(r"_{2,}|\\phantom|&nbsp;\s*&nbsp;", prompt_html, re.IGNORECASE):
        raise ValueError("Immediate-correction cue must not contain a new blank.")
    if not re.search(r"\b(?:try|retry|revise|revised)\b", prompt_text):
        raise ValueError("Section 2 must explicitly invite a genuine retry.")
    if not re.search(
        r"\b(?:reason|reasoning|explain|describe|changed|reconsider)\b", prompt_text
    ):
        raise ValueError("Section 2 must request a brief account of the changed reasoning.")

    question_tokens = set(_visible_words(question))
    cue_tokens = [
        token for token in _visible_words(prompt_html)
        if token not in {
            "replace", "revise", "correct", "change", "enter", "fix", "only", "your",
            "the", "a", "an", "with", "in", "of", "to", "that", "this", "part",
        }
    ]
    if len(cue_tokens) >= 6:
        overlap = sum(token in question_tokens for token in cue_tokens) / len(cue_tokens)
        if overlap > 0.55:
            raise ValueError("Immediate-correction cue repeats too much of the original question.")
    return immediate


def validate_spec(spec, include_transfer_practice=None):
    """Reject incomplete model output before it becomes a broken learning page.

    Enforces the four-section contract: matched scenes/steps s1-s4, exactly one enabled
    visual engine pointing at an existing (non-s2) scene, per-scene timed cue targets, the
    gated reveal, the S2 general-rule + worked-example markup (including the cache markers),
    the fixed S2/S3 narration phrases, 1-3 well-formed key concepts, and complete Section 3
    retry data with the canonical verdict prefixes.

    Args:
      spec: The authored four-section feedback spec (scenes, steps, graph, widget,
        concepts, retry, gateLastStep). Not mutated.
      include_transfer_practice: Accepted for signature compatibility; unused.

    Returns:
      The unchanged `spec` when every check passes.

    Raises:
      ValueError: Describing the first violated contract; these messages are fed back to
        the model on retry.
    """
    scenes = spec.get("scenes", [])
    steps = spec.get("steps", [])
    if len(scenes) < 4 or len(steps) < 4 or len(scenes) != len(steps):
        raise ValueError("Feedback must contain at least four matched scenes and narration steps.")
    scene_ids = [scene.get("id") for scene in scenes]
    if len(scene_ids) != len(set(scene_ids)) or any(step.get("scene") not in scene_ids for step in steps):
        raise ValueError("Every narration step must reference one unique, existing scene.")
    graph_on = bool(spec.get("graph", {}).get("enabled"))
    widget_on = bool(spec.get("widget", {}).get("enabled"))
    if graph_on == widget_on:
        raise ValueError("Feedback must enable exactly one interactive visual (graph or widget).")
    visual = spec["graph"] if graph_on else spec["widget"]
    if visual.get("scene") not in scene_ids:
        raise ValueError("The interactive visual must reference an existing scene.")
    if not spec.get("gateLastStep"):
        raise ValueError("The correct answer must remain gated until the student requests it.")
    if steps[-2].get("scene") == steps[-1].get("scene"):
        raise ValueError("The try-again step and answer reveal must be separate scenes.")
    scenes_by_id = {scene.get("id"): scene for scene in scenes}
    visual_scene = visual.get("scene")
    for scene_id in ("s1", "s2", "s3", "s4"):
        scene = scenes_by_id.get(scene_id, {})
        cue_source = scene.get("html", "")
        if scene_id == visual_scene and widget_on:
            cue_source += "\n" + spec.get("widget", {}).get("js", "")
        if scene_id == visual_scene and graph_on:
            continue  # the built-in graph creates its own synchronized cue targets
        required = 3 if scene_id == "s1" and visual_scene == "s1" and widget_on else (
            2 if scene_id in ("s1", "s2") else 1
        )
        cue_count = max(cue_source.count("data-cue-label"), cue_source.count("cueLabel"))
        timing_count = max(cue_source.count("data-at"), cue_source.count("dataset.at"))
        if cue_count < required or timing_count < required:
            raise ValueError(
                f"{scene_id.upper()} must include {required} timed, labeled visual cue target(s)."
            )
    if widget_on and visual_scene == "s1":
        widget_source = spec.get("widget", {}).get("js", "")
        for semantic_role in ("student-meaning", "required-relationship"):
            if semantic_role not in widget_source:
                raise ValueError(
                    "S1 must draw and tag the on-figure semantic roles "
                    "'student-meaning' and 'required-relationship'."
                )
    if visual_scene == "s2":
        raise ValueError(
            "S2 is question-level cached content and cannot own the response-specific interactive visual."
        )
    s2_source = scenes_by_id.get("s2", {}).get("html", "")
    if visual_scene == "s2" and widget_on:
        s2_source += "\n" + spec.get("widget", {}).get("js", "")
    s2_lower = s2_source.lower()
    if not any(signal in s2_lower for signal in (
        "general rule", "general-rule", "rule-frac", "data-cue-label=\"rule",
        "data-cue-label='rule",
    )):
        raise ValueError("S2 must contain a distinct general-rule representation.")
    _extract_worked_example_fragment(s2_source)
    s2_narration = next((step.get("text", "") for step in steps if step.get("scene") == "s2"), "")
    if len(s2_narration.split()) < 26:
        raise ValueError("S2 narration must explain the general rule before applying its worked example.")
    normalized_s2_narration = s2_narration.replace("’", "'").lower()
    if "let's look at a new example." not in normalized_s2_narration:
        raise ValueError("S2 narration must say: Let's look at a new example.")
    s3_narration = next((step.get("text", "") for step in steps if step.get("scene") == "s3"), "")
    normalized_s3_narration = s3_narration.replace("’", "'").strip().lower()
    if not normalized_s3_narration.startswith("let's go back to the problem you were working on."):
        raise ValueError(
            "S3 narration must begin: Let's go back to the problem you were working on."
        )
    symbolic_markers = ("mathy", "big-math", "frac", "rule-frac", "<sup", "<sub", "=", "−", "→")
    if not any(marker in s2_source for marker in symbolic_markers):
        raise ValueError("S2 must display its general rule and worked example as symbolic mathematics.")
    concepts = spec.get("concepts", [])
    if not 1 <= len(concepts) <= 3:
        raise ValueError("Feedback must include one to three canonical key concepts.")
    concept_ids = [concept.get("id") for concept in concepts]
    if len(concept_ids) != len(set(concept_ids)):
        raise ValueError("Every key concept must have a unique id.")
    if any(not concept.get("label", "").strip() for concept in concepts):
        raise ValueError("Every key concept must include a canonical textbook label.")
    if any(not concept.get("body_html", "").strip() for concept in concepts):
        raise ValueError("Every key concept must include a process-oriented explanation.")
    retry = spec.get("retry", {})
    if not retry.get("prompt", "").strip() or not retry.get("canonical_answer", "").strip():
        raise ValueError("Section 3 must include a focused prompt and answer-checking data.")
    for field in ("correct_feedback", "partial_feedback", "incorrect_feedback"):
        if not retry.get(field, "").strip():
            raise ValueError(f"Section 3 must include {field} before Reveal can be unlocked.")
    expected_prefixes = {
        "correct_feedback": "correct",
        "partial_feedback": "partly correct",
        "incorrect_feedback": "not quite",
    }
    for field, prefix in expected_prefixes.items():
        if not retry.get(field, "").strip().lower().startswith(prefix):
            raise ValueError(f"Section 3 {field} must begin with '{prefix.title()}'.")
    return spec


def _claude_asks_why_wrong(value):
    """Recognize the intended first-retry reflection without relying on one word order.

    Args:
      value: Narration/prompt text (HTML allowed; tags are stripped).

    Returns:
      True when the text both asks for a reason (why/explain/reason) and identifies a
      mismatch (wrong/incorrect/cannot/…), else False.
    """
    plain = html_lib.unescape(re.sub(r"<[^>]+>", " ", str(value))).lower()
    asks_for_reason = bool(re.search(r"\b(?:why|explain|reason)\b", plain))
    identifies_mismatch = bool(re.search(
        r"\b(?:wrong|incorrect|invalid|cannot|can't|does\s+not|doesn't|fails?\s+to)\b",
        plain,
    ))
    return asks_for_reason and identifies_mismatch


def _validate_claude_quality_contract(spec, student_response, correct_answer=""):
    """Strict optional audit for prompt tuning; ordinary generation does not depend on it.

    Checks the full Claude five-section pedagogical contract: scene/step order, exact
    student-response fidelity, shared player atoms and cue counts per scene, visible-text
    and narration word limits, widget requirements, answer-leak detection before Section 5,
    and the retry1/retry2 verdict metadata.

    Args:
      spec: The Claude-authored five-section spec. Not mutated.
      student_response: The exact response text the spec must preserve.
      correct_answer: The correct answer, used only for answer-leak detection.

    Returns:
      The unchanged `spec` when every check passes.

    Raises:
      ValueError: Describing the first violated quality rule. validate_claude_spec
        downgrades these to stderr warnings unless CLAUDE_STRICT_VALIDATION is set.
    """
    if spec.get("flow_version") != "claude_two_retry_v1":
        raise ValueError("Claude feedback must use flow_version claude_two_retry_v1.")
    scenes = spec.get("scenes", [])
    steps = spec.get("steps", [])
    expected_ids = ["s1", "s2", "s3", "s4", "s5"]
    if [scene.get("id") for scene in scenes] != expected_ids:
        raise ValueError("Claude feedback must contain scenes s1-s5 in order.")
    if [step.get("scene") for step in steps] != expected_ids:
        raise ValueError("Claude narration must contain matched steps s1-s5 in order.")
    if spec.get("student_response_text") != student_response:
        raise ValueError("Claude must copy student_response_text exactly from the source.")
    response_html = str(spec.get("student_response_html", "")).strip()
    if not response_html:
        raise ValueError("Claude must render the complete student response in Section 1.")
    if re.search(r"<script\b|\son[a-z]+\s*=", response_html, re.IGNORECASE):
        raise ValueError("student_response_html must not contain scripts or event handlers.")
    if re.search(r"\sstyle\s*=", response_html, re.IGNORECASE):
        raise ValueError("Claude student_response_html must use the shared player styles.")

    def cue_tags(scene_html):
        tags = re.findall(r"<[^>]+>", str(scene_html))
        return [
            tag for tag in tags
            if re.search(r"\bclass\s*=\s*([\"'])[^\"']*\bcue\b[^\"']*\1", tag, re.IGNORECASE)
        ]

    def visible_word_count(scene_html):
        plain = html_lib.unescape(re.sub(r"<[^>]+>", " ", str(scene_html)))
        return len(re.findall(r"[A-Za-z]+(?:'[A-Za-z]+)?", plain))

    def has_class_tokens(scene_html, *tokens):
        for match in re.finditer(r"\bclass\s*=\s*([\"'])([^\"']*)\1", str(scene_html), re.IGNORECASE):
            classes = set(match.group(2).split())
            if set(tokens).issubset(classes):
                return True
        return False

    def count_class_tokens(scene_html, *tokens):
        count = 0
        for match in re.finditer(r"\bclass\s*=\s*([\"'])([^\"']*)\1", str(scene_html), re.IGNORECASE):
            if set(tokens).issubset(set(match.group(2).split())):
                count += 1
        return count

    for scene in scenes[1:]:
        scene_html = str(scene.get("html", ""))
        if re.search(r"\sstyle\s*=", scene_html, re.IGNORECASE):
            raise ValueError("Claude scenes must use the shared OpenAI player classes, not inline styles.")
        if re.search(r"<\s*(?:p|ul|ol|li)\b", scene_html, re.IGNORECASE):
            raise ValueError("Claude scenes must keep explanations in narration and show only compact mathematics.")

    required_scene_atoms = {
        "s2": [("big-math",)],
        "s3": [("rule-frac",), ("fix-step", "hero")],
        "s4": [("big-math",)],
        "s5": [("fix-step", "hero"), ("fix-step",)],
    }
    for scene in scenes[1:]:
        for required_tokens in required_scene_atoms[scene["id"]]:
            if not has_class_tokens(scene.get("html", ""), *required_tokens):
                raise ValueError(
                    f"Claude {scene['id'].upper()} must use the deployed OpenAI player atom: "
                    + " ".join(required_tokens)
                )

    for scene_id in ("s2", "s4"):
        scene_html = scenes[expected_ids.index(scene_id)].get("html", "")
        if not has_class_tokens(scene_html, "retry-question", "cue"):
            raise ValueError(f"Claude {scene_id.upper()} must visibly show one spotlighted retry question.")
        if not has_class_tokens(scene_html, "big-math", "background-math"):
            raise ValueError(f"Claude {scene_id.upper()} must keep the original expression as background math.")
        if has_class_tokens(scene_html, "big-math", "cue"):
            raise ValueError(f"Claude {scene_id.upper()} must not spotlight the background expression.")

    if count_class_tokens(scenes[2].get("html", ""), "focus-group") != 2:
        raise ValueError("Claude S3 must separate the general rule and worked example into two focus groups.")

    minimum_fractions = {"s2": 1, "s3": 2, "s4": 1, "s5": 1}
    for scene in scenes[1:]:
        if count_class_tokens(scene.get("html", ""), "frac") < minimum_fractions[scene["id"]]:
            raise ValueError(f"Claude {scene['id'].upper()} must render quotients with the shared frac atom.")
    s5_nonhero_reason = False
    for match in re.finditer(r"\bclass\s*=\s*([\"'])([^\"']*)\1", scenes[4].get("html", ""), re.IGNORECASE):
        classes = set(match.group(2).split())
        if "fix-step" in classes and "hero" not in classes:
            s5_nonhero_reason = True
            break
    if not s5_nonhero_reason:
        raise ValueError("Claude S5 must include one non-hero fix-step for the item-specific reason.")

    expected_cues = {"s2": 1, "s3": 5, "s4": 1, "s5": 2}
    for scene in scenes[1:]:
        tags = cue_tags(scene.get("html", ""))
        expected = expected_cues[scene["id"]]
        if len(tags) != expected:
            raise ValueError(f"Claude {scene['id'].upper()} must contain exactly {expected} voice cue target(s).")
        for tag in tags:
            if not re.search(r"\bdata-at\s*=", tag, re.IGNORECASE) or not re.search(
                r"\bdata-cue-label\s*=", tag, re.IGNORECASE
            ):
                raise ValueError("Every Claude voice cue needs data-at and data-cue-label.")

    visible_word_limits = {"s2": 32, "s3": 30, "s4": 30, "s5": 30}
    for scene in scenes[1:]:
        if visible_word_count(scene.get("html", "")) > visible_word_limits[scene["id"]]:
            raise ValueError(f"Claude {scene['id'].upper()} contains too much visible text.")

    graph = spec.get("graph", {})
    widget = spec.get("widget", {})
    if graph.get("enabled") or not widget.get("enabled") or widget.get("scene") != "s1":
        raise ValueError("Claude Section 1 must use exactly one custom widget and no generic graph.")
    widget_js = str(widget.get("js", ""))
    if not re.search(r"type=[\\\"']range|type\s*=\s*[\\\"']range", widget_js, re.IGNORECASE):
        raise ValueError("Claude Section 1 widget must include a range slider.")
    if "setProgress" not in widget_js or "layout" not in widget_js:
        raise ValueError("Claude Section 1 widget must implement setProgress and layout.")
    if "widgetMount" not in scenes[0].get("html", ""):
        raise ValueError("Claude Section 1 must include the widgetMount placeholder.")
    if re.search(r"your\s+(?:complete\s+)?(?:response|answer)\s*:", widget_js, re.IGNORECASE):
        raise ValueError("Claude Section 1 widget must not duplicate the host response card.")
    if re.search(r"<\s*(?:p|ul|ol|li)\b|createElement\s*\(\s*['\"](?:p|ul|ol|li)['\"]", widget_js, re.IGNORECASE):
        raise ValueError("Claude Section 1 widget must not contain explanatory paragraphs or lists.")
    if "cue" not in widget_js or "data-cue-label" not in widget_js:
        raise ValueError("Claude Section 1 must spotlight the student's mathematical object.")
    if re.search(r"your\s+quotient", widget_js, re.IGNORECASE):
        raise ValueError("Claude Section 1 must visualize the expression's role, not add a quotient readout.")
    if re.search(
        r"if\s*\([^{}]+\)\s*\{\s*[A-Za-z_$][\w$]*\s*=\s*(['\"])\1\s*;\s*continue\s*;",
        widget_js,
    ):
        raise ValueError("Claude Section 1 must not erase an accumulated SVG path at an out-of-range sample.")
    view_box_match = re.search(
        r"viewBox\s*:\s*(['\"])0\s+0\s+([\d.]+)\s+([\d.]+)\1",
        widget_js,
        re.IGNORECASE,
    )
    band_match = re.search(r"\bBAND\s*=\s*([\d.]+)", widget_js)
    if view_box_match and band_match and float(view_box_match.group(3)) < float(band_match.group(1)) + 36:
        raise ValueError("Claude Section 1 viewBox must leave room below the role segment for its labels.")

    source_plain = html_lib.unescape(re.sub(r"<[^>]+>", "", student_response))
    answer_plain = html_lib.unescape(re.sub(r"<[^>]+>", "", correct_answer))
    for variable, constant in re.findall(r"\b([A-Za-z])\s*\+\s*(\d+)\b", source_plain):
        expression = re.sub(r"\s+", "", f"{variable}+{constant}").lower()
        normalized_answer = re.sub(r"\s+", "", answer_plain).lower()
        if expression in normalized_answer:
            continue
        negative_anchor = re.search(rf"(?:-|−)\s*{re.escape(constant)}\b", widget_js)
        role_language = re.search(r"\b(?:from|start|anchor|endpoint)\b", widget_js, re.IGNORECASE)
        if not negative_anchor or not role_language:
            raise ValueError(
                f"Claude Section 1 must show {variable}+{constant} as displacement "
                f"from -{constant} to {variable}."
            )

    early_source = "\n".join(
        [scene.get("html", "") for scene in scenes[:4]]
        + [step.get("text", "") for step in steps[:4]]
        + [widget_js]
    ).lower()
    if "correct answer" in early_source or "the answer is" in early_source:
        raise ValueError("Claude must not reveal the correct answer before Section 5.")
    def math_fragments(value):
        plain = html_lib.unescape(re.sub(r"<[^>]+>", "", str(value))).lower()
        plain = plain.replace("−", "-").replace("–", "-").replace("—", "-")
        plain = re.sub(r"\s+", "", plain)
        return set(re.findall(r"[a-z](?:\^\d+)?[+\-](?:[a-z]|\d+)", plain))

    answer_only_fragments = math_fragments(correct_answer) - math_fragments(student_response)
    leaked = sorted(fragment for fragment in answer_only_fragments if fragment in math_fragments(early_source))
    if leaked:
        raise ValueError(
            "Claude exposed answer-only mathematical fragment(s) before Section 5: "
            + ", ".join(leaked)
        )
    narration_word_limits = [28, 28, 85, 24, 40]
    for index, (step, word_limit) in enumerate(zip(steps, narration_word_limits), start=1):
        if len(step.get("text", "").split()) > word_limit:
            raise ValueError(f"Claude Section {index} narration must be {word_limit} words or fewer.")

    section2_plain = html_lib.unescape(re.sub(r"<[^>]+>", " ", scenes[1].get("html", ""))).lower()
    if "denominator is the" in section2_plain or "general rule" in section2_plain:
        raise ValueError("Claude Section 2 must be assessment-only and cannot teach the rule.")
    section2_narration = steps[1].get("text", "")
    section2_retry_prompt = spec.get("retry1", {}).get("prompt", "")
    explanation_source = section2_narration + " " + section2_retry_prompt
    if not _claude_asks_why_wrong(explanation_source):
        raise ValueError("Claude Section 2 must ask why the learner's exact response is wrong.")

    section3 = scenes[2].get("html", "")
    section3_lower = section3.lower()
    if "general rule" not in section3_lower or "worked example" not in section3_lower:
        raise ValueError("Claude Section 3 must cue General rule before Worked example.")
    if not any(marker in section3 for marker in ("=", "<sup", "<sub", "mathy", "&minus;", "−")):
        raise ValueError("Claude Section 3 must teach with mathematical expressions.")
    if section3_lower.index("general rule") > section3_lower.index("worked example"):
        raise ValueError("Claude Section 3 must show the General rule before the Worked example.")
    section3_narration = steps[2].get("text", "")
    if len(section3_narration.split()) < 55:
        raise ValueError("Claude Section 3 narration must fully explain the rule and worked example.")
    if not re.search(r"\b(?:knowledge point|key idea|concept)\b", section3_narration, re.IGNORECASE):
        raise ValueError("Claude Section 3 must explicitly name the knowledge point.")
    if not re.search(r"let['’]s look at a new example", section3_narration, re.IGNORECASE):
        raise ValueError("Claude Section 3 must explicitly transition to a new example.")
    section3_math = html_lib.unescape(re.sub(r"<[^>]+>", " ", section3))
    if section3_math.count("=") + section3_math.count("⇒") < 3:
        raise ValueError("Claude Section 3 must show a complete symbolic application of the knowledge point.")
    if not re.search(
        r"let['’]s go back to the problem you were working on",
        steps[3].get("text", ""),
        re.IGNORECASE,
    ):
        raise ValueError("Claude Section 4 must explicitly transition back to the learner's problem.")
    section4_source = (
        steps[3].get("text", "") + " " + spec.get("retry2", {}).get("prompt", "")
    ).lower()
    if any(term in section4_source for term in ("why", "reason", "explain", "justify")):
        raise ValueError("Claude Section 4 must not ask the learner to explain again.")
    if not re.search(r"\b(?:which|what)\b", steps[3].get("text", ""), re.IGNORECASE):
        raise ValueError("Claude Section 4 must ask a focused knowledge-hinge question.")
    if "corrected limit expression" in section4_source or "rewrite the original" in section4_source:
        raise ValueError("Claude Section 4 must not merely repeat the original problem.")
    if not any(term in section4_source for term in ("answer", "correct", "enter", "fill", "response")):
        raise ValueError("Claude Section 4 must ask only for the corrected response.")

    for retry_name in ("retry1", "retry2"):
        retry = spec.get(retry_name, {})
        if not retry.get("prompt", "").strip() or not retry.get("canonical_answer", "").strip():
            raise ValueError(f"Claude {retry_name} needs a prompt and answer-checking data.")
        for field in ("correct_feedback", "partial_feedback", "incorrect_feedback"):
            if not retry.get(field, "").strip():
                raise ValueError(f"Claude {retry_name} must include {field}.")
    if spec["retry1"]["correct_feedback"] != "Correct." or any(
        spec["retry1"][field] != "Incorrect."
        for field in ("partial_feedback", "incorrect_feedback")
    ):
        raise ValueError("Claude retry1 safety metadata must retain the canonical verdict labels.")
    if not spec["retry2"]["correct_feedback"].startswith("Correct."):
        raise ValueError("Claude retry2 correct feedback must begin with 'Correct.'.")
    for field in ("partial_feedback", "incorrect_feedback"):
        if not spec["retry2"][field].startswith("Incorrect."):
            raise ValueError("Claude retry2 wrong feedback must begin with 'Incorrect.'.")
        if len(spec["retry2"][field].split()) > 18:
            raise ValueError("Claude retry2 wrong feedback must stay concise.")
    return spec


def validate_claude_spec(spec, student_response, correct_answer=""):
    """Require a runnable five-section page; report pedagogical deviations as warnings.

    Hard checks: flow_version, scenes/steps s1-s5 in order, exact student_response_text,
    script/handler-free authored HTML, retry grading data, and worked-example markers in S3.
    The stricter quality contract runs afterwards; its failures raise only when the
    CLAUDE_STRICT_VALIDATION env var is truthy, otherwise they print warnings to stderr.

    Args:
      spec: The Claude-authored five-section spec. Not mutated.
      student_response: The exact response text the spec must preserve.
      correct_answer: The correct answer, forwarded to the quality contract's leak check.

    Returns:
      The unchanged `spec` when the hard checks pass.

    Raises:
      ValueError: When any hard check fails (or a quality check fails in strict mode).
    """
    scenes = spec.get("scenes", [])
    steps = spec.get("steps", [])
    expected_ids = ["s1", "s2", "s3", "s4", "s5"]
    if spec.get("flow_version") != "claude_two_retry_v1":
        raise ValueError("Claude feedback is missing the five-section flow version.")
    if [scene.get("id") for scene in scenes] != expected_ids:
        raise ValueError("Claude feedback must contain runnable scenes s1-s5 in order.")
    if [step.get("scene") for step in steps] != expected_ids:
        raise ValueError("Claude feedback must contain narration steps s1-s5 in order.")
    if spec.get("student_response_text") != student_response:
        raise ValueError("Claude feedback lost the original student response.")

    authored_html = [spec.get("student_response_html", "")]
    authored_html.extend(scene.get("html", "") for scene in scenes)
    for value in authored_html:
        if re.search(r"<script\b|\son[a-z]+\s*=", str(value), re.IGNORECASE):
            raise ValueError("Claude scene HTML cannot contain scripts or event handlers.")

    for retry_name in ("retry1", "retry2"):
        retry = spec.get(retry_name, {})
        if not str(retry.get("prompt", "")).strip() or not str(
            retry.get("canonical_answer", "")
        ).strip():
            raise ValueError(
                f"Claude {retry_name} is missing the grading data required for live feedback."
            )
    _extract_worked_example_fragment(scenes[2].get("html", ""))

    strict = os.environ.get("CLAUDE_STRICT_VALIDATION", "").strip().lower() in {
        "1", "true", "yes", "on",
    }
    try:
        _validate_claude_quality_contract(spec, student_response, correct_answer)
    except ValueError as exc:
        if strict:
            raise
        print(f"  [claude quality warning] {exc}", file=sys.stderr)
    return spec


def normalize_retry_feedback(spec):
    """Make the Section 3 verdict immediately unambiguous before any explanation.

    Mutates spec["retry"] in place: prefixes correct/partial/incorrect feedback with the
    canonical "Correct." / "Partly correct." / "Not quite." openers when missing, and
    appends "Try again." to non-question wrong-answer feedback that lacks it.

    Args:
      spec: Any spec (or core blueprint) dict carrying a "retry" object.

    Returns:
      The same `spec`, normalized in place.
    """
    retry = spec.get("retry", {})
    prefixes = {
        "correct_feedback": "Correct.",
        "partial_feedback": "Partly correct.",
        "incorrect_feedback": "Not quite.",
    }
    accepted_starts = {
        "correct_feedback": ("correct",),
        "partial_feedback": ("partly correct",),
        "incorrect_feedback": ("not quite",),
    }
    for field, prefix in prefixes.items():
        text = str(retry.get(field, "")).strip()
        if text and not text.lower().startswith(accepted_starts[field]):
            retry[field] = f"{prefix} {text}"
    for field in ("partial_feedback", "incorrect_feedback"):
        text = str(retry.get(field, "")).strip()
        if text and not text.endswith("?") and not re.search(r"\btry again\b", text, re.IGNORECASE):
            retry[field] = text + " Try again."
    return spec


def normalize_claude_feedback(spec):
    # These fields keep the generated spec valid and provide grading context only. The player
    # never displays them when a learner submits a retry; /api/retry-feedback must respond first.
    """Normalize private grading metadata without rewriting Claude's visible sections.

    Mutates `spec` in place: forces retry1's feedback strings to the canonical
    "Correct."/"Incorrect." verdict labels and prefixes retry2's feedback with
    "Correct." / "Incorrect." when missing.

    Args:
      spec: The Claude five-section spec carrying "retry1" and "retry2" objects.

    Returns:
      The same `spec`, normalized in place.
    """
    retry1 = spec.get("retry1", {})
    retry1["correct_feedback"] = "Correct."
    retry1["partial_feedback"] = "Incorrect."
    retry1["incorrect_feedback"] = "Incorrect."
    retry2 = spec.get("retry2", {})
    correct = str(retry2.get("correct_feedback", "")).strip()
    if correct and not correct.lower().startswith("correct"):
        retry2["correct_feedback"] = f"Correct. {correct}"
    for field in ("partial_feedback", "incorrect_feedback"):
        text = str(retry2.get(field, "")).strip()
        if text and not text.lower().startswith("incorrect"):
            retry2[field] = f"Incorrect. {text}"
    return spec


def normalize_claude_scene_atoms(spec):
    """Repair two common Claude rendering slips before enforcing the shared player contract.

    Mutates `spec` in place: rewrites nested rule-frac spans in scenes s2-s5 into the
    shared frac atom, removes path-erasing `d=''; continue` branches from the widget js,
    and grows the widget viewBox height when it leaves no room for labels below BAND.

    Args:
      spec: The Claude five-section spec (scenes + widget).

    Returns:
      The same `spec`, repaired in place.
    """
    nested_rule_fraction = re.compile(
        r'<span\s+class=(["\'])rule-frac\1>\s*'
        r'<span>(.*?)</span>\s*<span>(.*?)</span>\s*</span>',
        re.IGNORECASE | re.DOTALL,
    )

    def fraction_replacement(match):
        return (
            '<span class="frac"><span class="top">'
            + match.group(2)
            + '</span><span class="bot">'
            + match.group(3)
            + '</span></span>'
        )

    for scene in spec.get("scenes", [])[1:]:
        scene["html"] = nested_rule_fraction.sub(fraction_replacement, scene.get("html", ""))

    widget = spec.get("widget", {})
    widget_js = str(widget.get("js", ""))
    # `d=''; continue` inside an out-of-range branch can erase the entire curve when the
    # final sample is outside the viewport. Preserve the accumulated visible path.
    widget["js"] = re.sub(
        r"(if\s*\([^{}]+\)\s*\{)\s*[A-Za-z_$][\w$]*\s*=\s*(['\"])\2\s*;\s*continue\s*;",
        r"\1continue;",
        widget_js,
    )
    widget_js = widget["js"]
    view_box_match = re.search(
        r"viewBox\s*:\s*(['\"])0\s+0\s+([\d.]+)\s+([\d.]+)\1",
        widget_js,
        re.IGNORECASE,
    )
    band_match = re.search(r"\bBAND\s*=\s*([\d.]+)", widget_js)
    if view_box_match and band_match:
        current_height = float(view_box_match.group(3))
        required_height = float(band_match.group(1)) + 44
        if current_height < required_height:
            replacement = (
                "viewBox:" + view_box_match.group(1) + "0 0 "
                + view_box_match.group(2) + " " + str(int(required_height))
                + view_box_match.group(1)
            )
            widget["js"] = (
                widget_js[:view_box_match.start()]
                + replacement
                + widget_js[view_box_match.end():]
            )
    return spec


def validate_openai_five_section_spec(spec, student_response):
    """Validate the inserted checkpoint without imposing a second content-design contract.

    Checks that Version 2 keeps the Version 1 inheritance intact: flow_version, scenes and
    steps s1-s5 in order, the exact learner response, exactly one visual engine on an
    existing scene, script-free content, retry1/retry2 grading data, the Section 2
    retry-with-reasoning checkpoint markup, the S3 worked-example markers and transition
    phrase, and the gated reveal.

    Args:
      spec: The derived OpenAI five-section spec. Not mutated.
      student_response: The exact response text the spec must preserve.

    Returns:
      The unchanged `spec` when every check passes.

    Raises:
      ValueError: Describing the first violated contract.
    """
    expected = ["s1", "s2", "s3", "s4", "s5"]
    scenes = spec.get("scenes", [])
    steps = spec.get("steps", [])
    if spec.get("flow_version") != "openai_v1_plus_immediate_correction_v1":
        raise ValueError("OpenAI Version 2 must be derived from the Version 1 learning path.")
    if [scene.get("id") for scene in scenes] != expected:
        raise ValueError("OpenAI Version 2 must contain scenes s1-s5 in order.")
    if [step.get("scene") for step in steps] != expected:
        raise ValueError("OpenAI Version 2 must contain matched narration steps s1-s5 in order.")
    if spec.get("student_response_text") != student_response:
        raise ValueError("OpenAI Version 2 lost the exact learner response.")
    graph_on = bool(spec.get("graph", {}).get("enabled"))
    widget_on = bool(spec.get("widget", {}).get("enabled"))
    if graph_on == widget_on:
        raise ValueError("The inherited Version 1 feedback must retain exactly one visual engine.")
    visual = spec["graph"] if graph_on else spec["widget"]
    if visual.get("scene") not in expected:
        raise ValueError("The inherited Version 1 visual points to a missing shifted scene.")
    for value in [spec.get("widget", {}).get("js", "")] + [
        scene.get("html", "") for scene in scenes
    ]:
        if re.search(r"<script\b|\son[a-z]+\s*=", str(value), re.IGNORECASE):
            raise ValueError("OpenAI Version 2 scene content cannot contain scripts or handlers.")
    for retry_name in ("retry1", "retry2"):
        retry = spec.get(retry_name, {})
        if not str(retry.get("prompt", "")).strip() or not str(
            retry.get("canonical_answer", "")
        ).strip():
            raise ValueError(f"{retry_name} is missing live answer-checking data.")
    section2_source = " ".join([
        str(steps[1].get("text", "")),
        str(spec.get("retry1", {}).get("prompt", "")),
        str(scenes[1].get("html", "")),
    ]).lower()
    if not re.search(r"\b(?:try|retry|revise|revised)\b", section2_source):
        raise ValueError("OpenAI Version 2 Section 2 must ask the learner to retry the item.")
    if not re.search(r"\b(?:reason|reasoning|explain|describe|changed)\b", section2_source):
        raise ValueError(
            "OpenAI Version 2 Section 2 must request the revised reasoning as well as the answer."
        )
    s2_html = str(scenes[1].get("html", ""))
    if "immediateRetryPrompt" not in s2_html or "immediateRetryResponse" not in s2_html:
        raise ValueError("Section 2 must contain the inserted immediate-correction checkpoint.")
    s3_html = str(scenes[2].get("html", ""))
    _extract_worked_example_fragment(s3_html)
    s3_text = str(steps[2].get("text", "")).replace("’", "'").lower()
    if "let's look at a new example" not in s3_text:
        raise ValueError("Section 3 must explicitly transition to a new example.")
    if not spec.get("gateLastStep"):
        raise ValueError("The inherited Version 1 reveal must remain gated.")
    return spec
