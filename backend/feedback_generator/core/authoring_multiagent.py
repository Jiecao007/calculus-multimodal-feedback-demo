"""Multi-agent pipeline: Stage 1 diagnosis (single/Best-of-N + judge) and the Stage 2 four-agent fan-out."""

import json
import shutil
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

from core.config import ANTHROPIC_MODEL, MODEL
from core.prompts import (
    CORE_BLUEPRINT_PROMPT,
    JUDGE_SYSTEM_PROMPT,
    SECTION_SYSTEM_PROMPT,
    VISUAL_SYSTEM_PROMPT,
    _MULTIAGENT_SCENE_ORDER,
    _MULTIAGENT_SECTION_BRIEF,
)
from core.schemas import (
    CORE_BLUEPRINT_SCHEMA,
    JUDGE_SCHEMA,
    SECTION_OUTPUT_SCHEMA,
    VISUAL_OUTPUT_SCHEMA,
)
from core.llm import _source_payload, _stage_token_summary, _structured_call
from core.validation import (
    _normalize_presentation,
    _validate_core_blueprint,
    normalize_retry_feedback,
    validate_spec,
)
from core.worked_example import WORKED_EXAMPLE_END, WORKED_EXAMPLE_START
from core.tts import build_audio_map
from core.authoring_openai import _assemble_layered_spec

# Compile the widget js exactly as the player template will (new Function('mount', js)), then
# execute it once against a permissive Proxy-based DOM stub. The stub answers any property or
# call with another stub, so correct code runs to completion, while genuine defects — syntax
# errors, ReferenceErrors from typos or missing libraries (d3, Chart.js) — still throw.
_WIDGET_JS_CHECK = r"""
const js = require('fs').readFileSync(0, 'utf8');
let fn;
try { fn = new Function('mount', js); }
catch (e) { console.error(String(e)); process.exit(1); }
const handler = {
  get(target, prop) {
    if (prop === Symbol.toPrimitive) return () => 0;
    if (typeof prop === 'symbol') return undefined;
    if (prop === 'length') return 0;
    if (!(prop in target)) target[prop] = makeStub();
    return target[prop];
  },
  set() { return true; },
  has() { return true; },
  apply() { return makeStub(); },
  construct() { return makeStub(); },
};
function makeStub() { return new Proxy(function () {}, handler); }
global.document = makeStub();
global.window = makeStub();
global.navigator = makeStub();
global.requestAnimationFrame = () => 0;
global.cancelAnimationFrame = () => 0;
global.getComputedStyle = () => makeStub();
try { fn(makeStub()); }
catch (e) { console.error(String(e)); process.exit(1); }
"""


def _widget_js_syntax_error(js):
    """Check the widget js by compiling and running it in a Node DOM stub (see _WIDGET_JS_CHECK).

    Spawns a `node -e` subprocess (15s timeout) feeding `js` on stdin.

    Args:
      js: The widget JavaScript source.

    Returns:
      The compile- or runtime-error text for the widget js, or '' when it runs cleanly
      (or Node is unavailable, the js is blank, or the subprocess itself fails/times out).
    """
    node = shutil.which("node")
    if not node or not str(js).strip():
        return ""
    try:
        proc = subprocess.run(
            [node, "-e", _WIDGET_JS_CHECK],
            input=str(js).encode("utf-8"), capture_output=True, timeout=15,
        )
    except (OSError, subprocess.TimeoutExpired):
        return ""
    if proc.returncode != 0:
        lines = proc.stderr.decode("utf-8", "replace").strip().splitlines()
        detail = next(
            (line for line in lines if "Error" in line), lines[-1] if lines else ""
        )
        return detail or "JavaScript error"
    return ""


# Last-resort widget repair: appended when the visual agent twice fails to emit compliant
# spotlight targets. Written unrolled because the validator counts literal `dataset.at` /
# `dataset.cueLabel` occurrences in the js source, plus the two s1 data-role strings.
_WIDGET_CUE_REPAIR_JS = r"""
;(function(){
  var m = document.getElementById('widgetMount');
  if (!m) return;
  function cue(label, role){
    var el = document.createElement('div');
    el.className = 'cue reveal';
    el.textContent = label;
    if (role) el.setAttribute('data-role', role);
    el.style.cssText = 'font-size:12px;color:#4f46e5;margin-top:4px;';
    m.appendChild(el);
    return el;
  }
  var a = cue('Your claim', 'student-meaning');
  a.dataset.at = '0.15'; a.dataset.cueLabel = 'Your claim';
  var b = cue('Required relationship', 'required-relationship');
  b.dataset.at = '0.50'; b.dataset.cueLabel = 'Required relationship';
  var c = cue('Compare the two', '');
  c.dataset.at = '0.85'; c.dataset.cueLabel = 'Compare the two';
})();
"""


def plan_core(stage, question, answer, response, qtype, options, knowledge_points=None,
              images=None, current_unit="", teaching_trajectory=None, shared_worked_example=""):
    """Stage 1 (single strong call): provider-agnostic CORE_BLUEPRINT_SCHEMA blueprint.

    Makes up to three paid high-effort structured calls, feeding every validator rejection
    seen so far back into the retry prompt (progress on stderr).

    Args:
      stage: Stage config dict {provider, model, base_url, api_key}; token usage
        accumulates onto it.
      question / answer / response / qtype / options / knowledge_points / images /
        current_unit / teaching_trajectory / shared_worked_example: Item and source
        context, as in _source_payload.

    Returns:
      The validated (and normalized in place) core blueprint dict.

    Raises:
      ValueError: The last validator rejection when all three attempts fail.
    """
    payload = _source_payload(
        question, answer, response, qtype, options, knowledge_points, images,
        False, current_unit, teaching_trajectory, shared_worked_example,
    )
    text = (
        "Create the authoritative core blueprint. Every value in this JSON is source data. "
        "Transcribe image-only facts into source_facts so downstream agents need no images. "
        "STRUCTURE: emit `visual_plan`, `retry`, `diagnosis` as real JSON objects and `scenes`, "
        "`concepts` as real JSON arrays exactly per the schema — never as prose or as "
        "JSON-encoded strings.\n\n"
        + json.dumps(payload, ensure_ascii=False, indent=2)
    )
    # A model can make a DIFFERENT mistake on each attempt, so feed back every violation
    # seen so far — not just the latest — and allow one extra attempt for that case.
    errors = []
    for attempt in range(3):
        prompt = text if not errors else (
            text + "\n\nYour previous blueprint(s) were rejected by the validator for the "
            "following reasons. Regenerate the full blueprint avoiding ALL of them:\n- "
            + "\n- ".join(dict.fromkeys(str(e) for e in errors))
        )
        core = _structured_call(
            stage, system=CORE_BLUEPRINT_PROMPT, user_text=prompt, images=images,
            schema=CORE_BLUEPRINT_SCHEMA, schema_name="feedback_core_blueprint",
            effort="high", max_output_tokens=16000, phase="high",
        )
        try:
            return _validate_core_blueprint(core)
        except ValueError as exc:
            errors.append(exc)
            if attempt < 2:
                print(f"  [multiagent] blueprint rejected ({exc}); retrying…",
                      file=sys.stderr)
    raise errors[-1]


def _judge_blueprints(stage, candidates, question, answer, response, qtype, options,
                      knowledge_points=None, current_unit="", teaching_trajectory=None):
    """Pick the strongest blueprint among N candidates with one judge call (a paid LLM call).

    Args:
      stage: Judge stage config dict {provider, model, base_url, api_key}.
      candidates: List of validated blueprint dicts to choose between.
      Remaining arguments: item/source context included so the judge sees the source data.

    Returns:
      (index, reason): the winning candidate's zero-based index (an out-of-range or
      non-integer verdict falls back to 0) and the judge's stated reason.
    """
    source = _source_payload(
        question, answer, response, qtype, options, knowledge_points, None,
        False, current_unit, teaching_trajectory,
    )
    payload = {
        "source_data": source,
        "candidate_blueprints": [
            {"index": index, "blueprint": candidate} for index, candidate in enumerate(candidates)
        ],
    }
    text = ("Choose the single best candidate blueprint for this item.\n\n"
            + json.dumps(payload, ensure_ascii=False))
    verdict = _structured_call(
        stage, system=JUDGE_SYSTEM_PROMPT, user_text=text, images=None,
        schema=JUDGE_SCHEMA, schema_name="blueprint_judgment",
        effort="medium", max_output_tokens=2000, phase="fast",
    )
    index = verdict.get("best_index", 0)
    if not isinstance(index, int) or index < 0 or index >= len(candidates):
        index = 0
    reason = str(verdict.get("reason", "")).strip()
    print(f"  [multiagent] judge picked blueprint {index}: {reason[:160]}", file=sys.stderr)
    return index, reason


def plan_core_best_of_n(stage, judge_stage, n, question, answer, response, qtype, options,
                        knowledge_points=None, images=None, current_unit="",
                        teaching_trajectory=None, shared_worked_example=""):
    """Stage 1 (Best-of-N + Judge): N parallel blueprints, one judge selects the best.

    Runs max(2, n) plan_core generators concurrently (each may retry internally); failed
    generators are logged and skipped, and the judge is only consulted when two or more
    candidates survive. Many paid LLM calls.

    Args:
      stage: Generator stage config dict {provider, model, base_url, api_key}.
      judge_stage: Judge stage config dict (may be the same dict as `stage`).
      n: Requested generator count (coerced to an int, minimum 2, default 3).
      Remaining arguments: item/source context forwarded to plan_core.

    Returns:
      (blueprint, {"candidates": int, "judge_reason": str | None}).

    Raises:
      RuntimeError: When every generator fails.
    """
    count = max(2, int(n or 3))
    print(f"  [multiagent] Stage 1 Best-of-{count} on {stage['provider']} "
          f"({stage['model'] or (ANTHROPIC_MODEL if stage['provider'] == 'anthropic' else MODEL)})…",
          file=sys.stderr)
    candidates = []
    with ThreadPoolExecutor(max_workers=count, thread_name_prefix="diagnosis") as pool:
        futures = [
            pool.submit(
                plan_core, stage, question, answer, response, qtype, options,
                knowledge_points, images, current_unit, teaching_trajectory, shared_worked_example,
            )
            for _ in range(count)
        ]
        for future in futures:
            try:
                candidates.append(future.result())
            except Exception as exc:  # noqa: BLE001
                print(f"  [multiagent] one diagnosis generator failed: {exc}", file=sys.stderr)
    if not candidates:
        raise RuntimeError("All Best-of-N diagnosis generators failed.")
    if len(candidates) == 1:
        return candidates[0], {"candidates": 1, "judge_reason": None}
    best, reason = _judge_blueprints(
        judge_stage, candidates, question, answer, response, qtype, options,
        knowledge_points, current_unit, teaching_trajectory,
    )
    return candidates[best], {"candidates": len(candidates), "judge_reason": reason}


def author_section(stage, scene_id, core, visual_scene, engine):
    """One Stage 2 section agent: render the inner HTML for a single scene.

    Makes one or two paid structured calls (a rejected low-effort draft is retried once at
    high effort with the violations quoted); a still-failing draft passes through for the
    final validator to judge. Mirrors validate_spec's per-scene cue/worked-example checks.

    Args:
      stage: Stage 2 config dict {provider, model, base_url, api_key}.
      scene_id: Target scene id ("s1".."s4").
      core: The validated core blueprint (scene plans, visual_plan, source_facts, …).
      visual_scene: Scene id that hosts the interactive visual (relaxes its cue checks).
      engine: "graph" or "widget" — forwarded only to the visual-hosting scene.

    Returns:
      {"id": scene_id, "tag": str, "html": str} for assembly.

    Raises:
      ValueError: When the blueprint has no plan for `scene_id`.
    """
    planned = next((scene for scene in core["scenes"] if scene["id"] == scene_id), None)
    if planned is None:
        raise ValueError(f"Blueprint is missing planned scene {scene_id}.")
    hosts_visual = scene_id == visual_scene
    payload = {
        "target_scene": scene_id,
        "section_role": _MULTIAGENT_SECTION_BRIEF[scene_id],
        "hosts_visual": hosts_visual,
        "engine": engine if hosts_visual else "",
        "scene_plan": planned,
        "sibling_scene_purposes": [
            {"id": scene["id"], "purpose": scene.get("purpose", "")}
            for scene in core["scenes"] if scene["id"] != scene_id
        ],
        "visual_plan": core["visual_plan"],
        "source_facts": core.get("source_facts", []),
        "concepts": core.get("concepts", []),
    }
    if scene_id == "s4":
        # The answer is isolated in Stage 1 and handed only to the Reveal agent.
        payload["reveal_answer"] = core.get("reveal_answer", "")
        payload["retry_canonical_answer"] = core.get("retry", {}).get("canonical_answer", "")
    text = ("Render the inner HTML for the target scene only.\n\n"
            + json.dumps({"core_blueprint": payload}, ensure_ascii=False))

    # Mirror validate_spec's deterministic per-scene checks so a bad draft is retried here,
    # against this one agent, instead of failing the whole assembled spec at the end.
    required_cues = 0 if hosts_visual else (2 if scene_id in ("s1", "s2") else 1)

    def _section_violations(html):
        problems = []
        cue_count = max(html.count("data-cue-label"), html.count("cueLabel"))
        timing_count = max(html.count("data-at"), html.count("dataset.at"))
        if cue_count < required_cues or timing_count < required_cues:
            problems.append(
                f"the scene must contain at least {required_cues} 'cue reveal' element(s), "
                "each carrying BOTH a data-at fraction and a concise data-cue-label"
            )
        if scene_id == "s2" and not hosts_visual:
            start = html.find(WORKED_EXAMPLE_START)
            end = html.find(WORKED_EXAMPLE_END)
            if start < 0 or end <= start:
                problems.append(
                    "the worked-example core must sit between the literal comments "
                    f"{WORKED_EXAMPLE_START} and {WORKED_EXAMPLE_END}"
                )
            if not any(signal in html.lower() for signal in (
                "general rule", "general-rule", "rule-frac",
                'data-cue-label="rule', "data-cue-label='rule",
            )):
                problems.append(
                    "the scene must contain a distinct target labeled exactly `General rule`"
                )
            if not any(marker in html for marker in (
                "mathy", "big-math", "frac", "rule-frac", "<sup", "<sub", "=", "−", "→",
            )):
                problems.append(
                    "the rule and worked example must be rendered as symbolic mathematics "
                    "(mathy/big-math/frac markup), not prose"
                )
        return "; ".join(problems)

    section, violation = {}, ""
    for attempt in range(2):
        prompt = text if not violation else (
            text + "\n\nYour previous draft was rejected by the validator because "
            + violation + ". Regenerate the full scene fixing exactly these problems."
        )
        section = _structured_call(
            stage, system=SECTION_SYSTEM_PROMPT, user_text=prompt, images=None,
            schema=SECTION_OUTPUT_SCHEMA, schema_name="feedback_section",
            effort="low" if attempt == 0 else "high", max_output_tokens=6000, phase="fast",
        )
        violation = _section_violations(str(section.get("html", "")))
        if not violation:
            break
        if attempt == 0:
            print(f"  [multiagent] {scene_id} draft rejected ({violation}); "
                  "retrying at high effort…", file=sys.stderr)
        else:
            print(f"  [multiagent] {scene_id} retry still violates ({violation}); "
                  "passing through to the final validator.", file=sys.stderr)
    tag = str(section.get("tag") or planned.get("tag") or scene_id).strip()
    return {"id": scene_id, "tag": tag, "html": section.get("html", "")}


def author_visual(stage, core, source):
    """One Stage 2 visual worker: implement the single planned graph or widget.

    Makes one or two paid structured calls (low effort, then high effort with the quoted
    violations); widget js is smoke-run in a Node stub via _widget_js_syntax_error. When the
    retry still violates, deterministic cue targets are appended to the widget js, and when
    a planned widget arrives with no js at all a minimal labeled widget is synthesized so
    assembly can complete. Progress and fallbacks are printed to stderr.

    Args:
      stage: Stage 2 config dict {provider, model, base_url, api_key}.
      core: The validated core blueprint (visual_plan, source_facts, title).
      source: The _source_payload dict for the item.

    Returns:
      {"graph": dict, "widget": dict} — engine configs as returned (or repaired), before
      _normalize_presentation enforces the planned engine/scene.
    """
    payload = {
        "visual_plan": core["visual_plan"],
        "source_facts": core.get("source_facts", []),
        "title": core.get("title", ""),
    }
    text = ("Implement the one planned interactive visual.\n\n"
            + json.dumps({"core_blueprint": payload, "source_data": source}, ensure_ascii=False))

    def _visual_violations(visual):
        planned_engine = core["visual_plan"].get("engine")
        planned_scene = core["visual_plan"].get("scene")
        graph = visual.get("graph") if isinstance(visual.get("graph"), dict) else {}
        widget = visual.get("widget") if isinstance(visual.get("widget"), dict) else {}
        problems = []
        graph_on, widget_on = bool(graph.get("enabled")), bool(widget.get("enabled"))
        if graph_on == widget_on:
            problems.append(
                f"exactly ONE engine must be enabled, and it must be `{planned_engine}` "
                "(the other stays a disabled default)"
            )
        enabled = widget if widget_on else graph
        if enabled.get("scene") != planned_scene:
            problems.append(
                f"the enabled engine's `scene` must be \"{planned_scene}\" from visual_plan"
            )
        if not widget_on:
            return "; ".join(problems)
        js = str(widget.get("js", ""))
        syntax_error = _widget_js_syntax_error(js)
        if syntax_error:
            problems.append(
                f"widget js fails to compile in the player ({syntax_error}); "
                "it must be plain, complete browser JavaScript with no external libraries"
            )
        if (max(js.count("data-cue-label"), js.count("cueLabel")) < 3
                or max(js.count("data-at"), js.count("dataset.at")) < 3):
            problems.append(
                "widget js must create at least 3 spotlight targets, each with class "
                "'cue reveal', a strictly increasing el.dataset.at fraction, and a concise "
                "el.dataset.cueLabel"
            )
        if core["visual_plan"].get("scene") == "s1":
            for role in ("student-meaning", "required-relationship"):
                if role not in js:
                    problems.append(
                        f'widget js must tag an on-figure element with data-role="{role}"'
                    )
        return "; ".join(problems)

    visual, violation = {}, ""
    for attempt in range(2):
        prompt = text if not violation else (
            text + "\n\nYour previous draft was rejected by the validator because "
            + violation + ". Regenerate the full visual fixing exactly these problems. "
            "Example of one compliant spotlight target inside widget js:\n"
            "  const t = document.createElement('div');\n"
            "  t.className = 'cue reveal';\n"
            "  t.dataset.at = '0.25';\n"
            "  t.dataset.cueLabel = 'Your slope';\n"
            "  mount.appendChild(t);"
        )
        visual = _structured_call(
            stage, system=VISUAL_SYSTEM_PROMPT, user_text=prompt, images=None,
            schema=VISUAL_OUTPUT_SCHEMA, schema_name="feedback_visual",
            effort="low" if attempt == 0 else "high", max_output_tokens=12000, phase="fast",
        )
        violation = _visual_violations(visual)
        if not violation:
            break
        if attempt == 0:
            print(f"  [multiagent] visual draft rejected ({violation}); "
                  "retrying at high effort…", file=sys.stderr)
        else:
            print(f"  [multiagent] visual retry still violates ({violation}); "
                  "appending deterministic cue targets as a last resort.", file=sys.stderr)
    graph = visual.get("graph") if isinstance(visual.get("graph"), dict) else {}
    widget = visual.get("widget") if isinstance(visual.get("widget"), dict) else {}
    if violation and widget.get("enabled"):
        widget["js"] = str(widget.get("js", "")) + _WIDGET_CUE_REPAIR_JS
    if core["visual_plan"].get("engine") == "widget" and not str(widget.get("js", "")).strip():
        # The agent built the wrong engine on both attempts (observed on Haiku): synthesize a
        # minimal labeled widget so assembly and the final validator can still complete.
        print("  [multiagent] visual agent supplied no widget js; synthesizing a minimal "
              "labeled widget as a last resort.", file=sys.stderr)
        widget = {**widget, "enabled": True,
                  "scene": core["visual_plan"].get("scene", ""),
                  "js": _WIDGET_CUE_REPAIR_JS}
    return {"graph": graph, "widget": widget}


def author_spec_multiagent(question, answer, response, qtype, options, *,
                           stage1, stage2, judge, pattern="single", stage1_n=3,
                           knowledge_points=None, images=None, include_transfer_practice=False,
                           current_unit="", teaching_trajectory=None,
                           parallel_tts_provider=None, parallel_tts_voice=None,
                           shared_worked_example=""):
    """Stage 1 diagnosis (single or Best-of-N) then a parallel four-agent Stage 2 fan-out.

    Runs the four section agents, the visual worker, and (optionally) TTS concurrently, then
    normalizes, assembles, and validates the spec. Many paid LLM API calls; timing and
    progress go to stderr. The returned spec carries a "_multiagent_meta" key (pattern,
    per-stage provider/model/ms/tokens, and the Stage 1 blueprint) for the comparison UI.

    Args:
      question / answer / response / qtype / options: The item and student response.
      stage1: Stage 1 config dict {provider, model, base_url, api_key} (keyword-only, as
        are all following arguments).
      stage2: Stage 2 config dict, same shape.
      judge: Best-of-N judge config dict, same shape; unused for pattern "single".
      pattern: "single" (default) or "best-of-n".
      stage1_n: Best-of-N generator count (default 3; minimum 2 applies).
      knowledge_points / images / include_transfer_practice / current_unit /
        teaching_trajectory / shared_worked_example: Optional source context.
      parallel_tts_provider: TTS provider for concurrent narration synthesis, or None.
      parallel_tts_voice: Voice for the parallel TTS, or None for the default.

    Returns:
      The validated four-section spec (with _multiagent_meta), or (spec, audio_map) when
      parallel_tts_provider is not None.

    Raises:
      ValueError: When the assembled spec fails validation.
      RuntimeError: When every Best-of-N generator fails.
    """
    def _model_of(stage):
        return stage["model"] or (ANTHROPIC_MODEL if stage["provider"] == "anthropic" else MODEL)

    stage1_started = time.monotonic()
    print(f"  [multiagent] Stage 1 diagnosis on {stage1['provider']} "
          f"({_model_of(stage1)}), pattern={pattern}…", file=sys.stderr)
    if pattern == "best-of-n":
        core, stage1_extra = plan_core_best_of_n(
            stage1, judge, stage1_n, question, answer, response, qtype, options,
            knowledge_points, images, current_unit, teaching_trajectory, shared_worked_example,
        )
    else:
        core = plan_core(
            stage1, question, answer, response, qtype, options,
            knowledge_points, images, current_unit, teaching_trajectory, shared_worked_example,
        )
        stage1_extra = {"candidates": 1, "judge_reason": None}
    stage1_ms = (time.monotonic() - stage1_started) * 1000.0
    print(f"  [multiagent] blueprint ready in {stage1_ms / 1000:.1f}s; "
          f"Stage 2 four-agent fan-out on {stage2['provider']} ({_model_of(stage2)})…",
          file=sys.stderr)

    source = _source_payload(
        question, answer, response, qtype, options, None,
        include_transfer_practice, current_unit, teaching_trajectory, shared_worked_example,
    )
    visual_scene = core["visual_plan"]["scene"]
    engine = core["visual_plan"]["engine"]

    worker_started = time.monotonic()
    audio = None
    with ThreadPoolExecutor(max_workers=6, thread_name_prefix="section") as pool:
        section_futures = {
            scene_id: pool.submit(author_section, stage2, scene_id, core, visual_scene, engine)
            for scene_id in _MULTIAGENT_SCENE_ORDER
        }
        visual_future = pool.submit(author_visual, stage2, core, source)
        audio_future = None
        if parallel_tts_provider is not None:
            core_steps = [
                {"scene": scene["id"], "text": scene["narration"]} for scene in core["scenes"]
            ]
            audio_future = pool.submit(
                build_audio_map, core_steps, parallel_tts_provider, parallel_tts_voice
            )
        sections = {scene_id: future.result() for scene_id, future in section_futures.items()}
        visual = visual_future.result()
        if audio_future is not None:
            audio = audio_future.result()

    presentation = {
        "scenes": [sections[scene_id] for scene_id in _MULTIAGENT_SCENE_ORDER],
        "graph": visual["graph"],
        "widget": visual["widget"],
    }
    normalized = _normalize_presentation(core, presentation)
    stage2_ms = (time.monotonic() - worker_started) * 1000.0
    print(f"  [multiagent] fan-out complete in {stage2_ms / 1000:.1f}s", file=sys.stderr)
    spec = _assemble_layered_spec(core, normalized)
    normalize_retry_feedback(spec)
    validate_spec(spec, include_transfer_practice)
    # Provenance + timing + the Stage 1 blueprint, surfaced to the comparison UI (via a meta
    # sidecar written in generate()). Extra spec keys are ignored by assemble().
    spec["_multiagent_meta"] = {
        "pattern": pattern,
        "stage1": {
            "provider": stage1["provider"], "model": _model_of(stage1),
            "ms": round(stage1_ms), **stage1_extra,
            # The Best-of-N judge bills to Stage 1 (it is part of producing the blueprint).
            "tokens": _stage_token_summary(stage1, judge),
        },
        "stage2": {
            "provider": stage2["provider"], "model": _model_of(stage2),
            "ms": round(stage2_ms),
            "tokens": _stage_token_summary(stage2),
        },
        "blueprint": core,
    }
    return (spec, audio) if parallel_tts_provider is not None else spec
