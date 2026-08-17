"""Deterministic HTML assembly of authored specs into the player templates."""

import html as html_lib
import json
import re

from core.config import CLAUDE_TEMPLATE_PATH, OPENAI_FIVE_SECTION_TEMPLATE_PATH, TEMPLATE_PATH
from core.validation import _disabled_graph, _disabled_widget


# ======================================================================================
# 3. Assemble the HTML
# ======================================================================================

def _scenes_html(scenes):
    """Render [{id, tag, html}] scenes into the template's stacked .scene div markup string."""
    out = []
    for sc in scenes:
        out.append(
            f'<div class="scene" data-scene="{sc["id"]}">'
            f'<div class="scene-tag">{sc["tag"]}</div>{sc["html"]}</div>'
        )
    return "\n".join(out)


def _safe_dom_id(value, fallback):
    """Sanitize `value` into a DOM-safe id (max 48 chars), or return `fallback` when empty."""
    value = re.sub(r"[^a-zA-Z0-9_-]+", "-", str(value)).strip("-")
    return value[:48] or fallback


_NON_CONCEPT_LABEL = re.compile(
    r"\b(?:roles?|check|strategy|matching|mistakes?|errors?|student response|"
    r"first step|use the rule|wrong sign|diagnos(?:e|is))\b",
    re.IGNORECASE,
)


def _canonical_topic_label(knowledge_points):
    """Choose a stable textbook concept when the model emits a diagnostic phrase.

    Args:
      knowledge_points: List of concept/skill strings (first item is the topic), or None.

    Returns:
      A canonical concept label (max 40 chars): a named concept when one is recognized,
      a broad topic ("Derivative", "Limit", …), or the singularized first knowledge point
      ("Calculus" when none exist).
    """
    points = [str(point).strip() for point in (knowledge_points or []) if str(point).strip()]
    topic = points[0] if points else ""
    skill = " ".join(points[1:])
    combined = f"{topic} {skill}".lower()

    named_concepts = (
        ("squeeze theorem", "Squeeze theorem"),
        ("chain rule", "Chain rule"),
        ("product rule", "Product rule"),
        ("quotient rule", "Quotient rule"),
        ("power rule", "Power rule"),
        ("l'hopital", "L'Hôpital's rule"),
        ("l’hopital", "L'Hôpital's rule"),
        ("implicit differentiation", "Implicit differentiation"),
        ("related rates", "Related rates"),
        ("mean value theorem", "Mean value theorem"),
    )
    for needle, label in named_concepts:
        if needle in combined:
            return label

    if "deriv" in combined or "differentiat" in combined:
        return "Derivative"
    if "continu" in skill.lower():
        return "Continuity"
    if "limit" in combined:
        return "Limit"
    if "integr" in combined:
        return "Integral"
    if "function" in combined:
        return "Function"
    if "trig" in combined:
        return "Trigonometric functions"

    fallback = re.sub(r"\s+", " ", topic).strip(" .") or "Calculus"
    if fallback.lower().endswith("ies"):
        fallback = fallback[:-3] + "y"
    elif fallback.lower().endswith("s") and not fallback.lower().endswith("ss"):
        fallback = fallback[:-1]
    return fallback[:40]


def _normalize_key_concepts(spec, knowledge_points):
    """Keep concept chips curricular; item-specific diagnosis belongs in the popup body.

    Mutates spec["concepts"] in place: any label that is empty, longer than 40 chars, or
    reads as a diagnostic phrase is replaced with the canonical topic label.

    Args:
      spec: The authored feedback spec carrying a "concepts" list.
      knowledge_points: Source knowledge points used to derive the fallback label.

    Returns:
      The same `spec`, normalized in place.
    """
    fallback = _canonical_topic_label(knowledge_points)
    for concept in spec.get("concepts", []):
        label = re.sub(r"\s+", " ", str(concept.get("label", ""))).strip()
        if not label or len(label) > 40 or _NON_CONCEPT_LABEL.search(label):
            concept["label"] = fallback
    return spec


def _concepts_html(concepts):
    """Render the key-concept chips plus their popup dialogs.

    Args:
      concepts: List of {id, label, title?, body_html, reveal_only?} concept dicts.

    Returns:
      HTML string with one chip button and one <dialog> per concept, or "" for no concepts.
      Labels/titles are escaped; body_html is trusted spec HTML inserted as-is.
    """
    if not concepts:
        return ""
    buttons, dialogs = [], []
    for index, concept in enumerate(concepts):
        cid = _safe_dom_id(concept.get("id"), f"concept-{index + 1}")
        reveal_class = " concept-reveal-only" if concept.get("reveal_only") else ""
        buttons.append(
            f'<button type="button" class="concept-chip{reveal_class}" '
            f'data-concept="{cid}">{html_lib.escape(concept.get("label", "Concept"))}</button>'
        )
        dialogs.append(
            f'<dialog class="concept-dialog" id="concept-{cid}">'
            f'<button type="button" class="concept-close" aria-label="Close">×</button>'
            f'<h2>{html_lib.escape(concept.get("title", concept.get("label", "Concept")))}</h2>'
            f'<div class="concept-body">{concept.get("body_html", "")}</div></dialog>'
        )
    return (
        '<section class="concepts" id="concepts"><span class="concept-lead">Key concepts:</span>'
        + "".join(buttons) + "</section>" + "".join(dialogs)
    )


def _transfer_html(transfer):
    """Render the hidden transfer-practice section for an enabled transfer config.

    Args:
      transfer: Transfer config dict; a falsy "enabled" returns "".

    Returns:
      HTML string for the hidden transfer section (question, answer entry, feedback area).
    """
    if not transfer.get("enabled"):
        return ""
    # Keep the response box neutral even if a model accidentally returns an answer-bearing
    # example. The transfer question supplies the task; the placeholder must never solve it.
    placeholder = "Enter your answer"
    return (
        '<section class="transfer" id="transfer" hidden>'
        '<div class="transfer-kicker">Transfer practice</div>'
        f'<div class="transfer-question">{transfer.get("question_html", "")}</div>'
        '<div class="transfer-entry">'
        f'<input id="transferAnswer" type="text" autocomplete="off" placeholder="{placeholder}" '
        'aria-label="Your answer to the transfer question">'
        '<button type="button" id="transferSubmit">Check answer</button></div>'
        '<div class="transfer-feedback" id="transferFeedback" role="status" aria-live="polite"></div>'
        '</section>'
    )


def _json_for_script(value):
    """JSON-encode `value` for inline <script> embedding, escaping "</" against tag breakout."""
    return json.dumps(value, ensure_ascii=False).replace("</", "<\\/")


def _assemble_correct_feedback_legacy(spec):
    """Legacy correct-response renderer retained for cache migration reference.

    Args:
      spec: Correct-response spec with title, knowledge_title, knowledge_explanation_html,
        and a "transfer" config (question_html, accepted answers, feedback strings).

    Returns:
      A complete standalone HTML document string (knowledge panel + transfer checker).
    """
    transfer = spec["transfer"]
    transfer_json = _json_for_script(transfer)
    title = html_lib.escape(spec.get("title", "Extend your understanding"))
    knowledge_title = html_lib.escape(spec.get("knowledge_title", "Generalizable knowledge"))
    knowledge_html = spec.get("knowledge_explanation_html", "")
    question_html = transfer.get("question_html", "")
    return f'''<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<style>
  :root {{ --ink:#0f172a; --muted:#64748b; --brand:#4f46e5; --ok:#15803d;
    --bad:#b91c1c; --border:#dbe3ef; --soft:#f6f8fc; }}
  * {{ box-sizing:border-box; }}
  body {{ margin:0; padding:18px; color:var(--ink); background:var(--soft);
    font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif; }}
  main {{ width:min(1180px,100%); margin:0 auto; display:grid;
    grid-template-columns:minmax(0,1.65fr) minmax(280px,.9fr);
    gap:16px; align-items:start; }}
  main > section {{ min-width:0; }}
  @media (max-width:900px) {{ main {{ grid-template-columns:1fr; }} }}
  section {{ background:#fff; border:1px solid var(--border); border-radius:16px;
    padding:clamp(20px,3vw,34px); box-shadow:0 5px 18px rgba(15,23,42,.06); }}
  .kicker {{ margin:0 0 8px; color:var(--brand); font-size:.78rem; font-weight:850;
    letter-spacing:.08em; text-transform:uppercase; }}
  h1 {{ margin:0 0 14px; font-size:clamp(1.35rem,2.4vw,1.9rem); line-height:1.25; }}
  .knowledge-body {{ color:#334155; }}
  .knowledge-body > :first-child {{ margin-top:0; }}
  .knowledge-body > :last-child {{ margin-bottom:0; }}
  .knowledge-body strong {{ color:var(--ink); }}
  .transfer-question {{ margin:4px 0 18px; font-size:1.08rem; font-weight:650; }}
  .entry {{ display:flex; gap:10px; align-items:center; flex-wrap:wrap; }}
  input {{ flex:1 1 320px; min-width:0; border:1.5px solid #a5b4fc; border-radius:10px;
    padding:11px 13px; color:var(--ink); background:#fff; font:inherit; }}
  input:focus {{ outline:3px solid rgba(79,70,229,.16); border-color:var(--brand); }}
  button {{ border:0; border-radius:10px; padding:11px 18px; color:#fff;
    background:var(--brand); font:inherit; font-weight:800; cursor:pointer; }}
  .feedback {{ min-height:1.6em; margin-top:13px; font-weight:650; }}
  .feedback.ok {{ color:var(--ok); }} .feedback.bad {{ color:var(--bad); }}
  .reminder {{ margin-top:8px; color:var(--muted); font-weight:400; }}
</style>
</head>
<body>
<main>
  <section aria-labelledby="knowledgeTitle">
    <p class="kicker">Generalizable knowledge</p>
    <h1 id="knowledgeTitle">{knowledge_title}</h1>
    <div class="knowledge-body">{knowledge_html}</div>
  </section>
  <section aria-labelledby="transferTitle">
    <p class="kicker">Transfer practice</p>
    <h1 id="transferTitle">Apply the idea in a new setting</h1>
    <div class="transfer-question">{question_html}</div>
    <div class="entry">
      <input id="answer" type="text" autocomplete="off" placeholder="Enter your answer"
        aria-label="Your answer to the transfer question">
      <button id="check" type="button">Check answer</button>
    </div>
    <div id="feedback" class="feedback" role="status" aria-live="polite"></div>
  </section>
</main>
<script>
  const transfer = {transfer_json};
  const input = document.getElementById('answer');
  const feedback = document.getElementById('feedback');
  const normalize = value => String(value ?? '').trim().toLowerCase().replace(/\\s+/g, ' ');
  function isCorrect(value) {{
    if (transfer.answer_kind === 'numeric') {{
      const numeric = Number(String(value).replace(/,/g, '').trim());
      return Number.isFinite(numeric)
        && Math.abs(numeric - Number(transfer.numeric_answer)) <= Number(transfer.numeric_tolerance || 0);
    }}
    const accepted = [...(transfer.accepted_answers || []), transfer.canonical_answer];
    return accepted.some(answer => normalize(answer) === normalize(value));
  }}
  function checkAnswer() {{
    if (!input.value.trim()) {{
      feedback.className = 'feedback bad';
      feedback.textContent = 'Enter an answer before checking.';
      return;
    }}
    if (isCorrect(input.value)) {{
      feedback.className = 'feedback ok';
      feedback.textContent = transfer.correct_feedback;
    }} else {{
      feedback.className = 'feedback bad';
      feedback.textContent = transfer.incorrect_feedback;
      if (transfer.knowledge_reminder) {{
        const reminder = document.createElement('div');
        reminder.className = 'reminder';
        reminder.textContent = transfer.knowledge_reminder;
        feedback.appendChild(reminder);
      }}
    }}
  }}
  document.getElementById('check').addEventListener('click', checkAnswer);
  input.addEventListener('keydown', event => {{ if (event.key === 'Enter') checkAnswer(); }});
</script>
</body>
</html>'''


def assemble_correct_feedback(spec):
    """Build congratulations plus one visually supported worked-example flow.

    Args:
      spec: Correct-response spec with congratulation, knowledge_component,
        worked_example_title, worked_example_prompt_html, worked_example_visual_html, and
        worked_steps ([{label, content_html, explanation}]). A congratulation that does not
        mention "congrat" is replaced with a fixed default.

    Returns:
      A complete standalone HTML document string with hover/focus-driven step highlighting.
    """
    title = html_lib.escape(spec.get("title", "Extend your understanding"))
    congrats_text = spec.get("congratulation", "").strip()
    if "congrat" not in congrats_text.lower():
        congrats_text = "Congratulations—you answered correctly."
    congrats = html_lib.escape(congrats_text)
    component = html_lib.escape(spec.get("knowledge_component", "Core knowledge"))
    example_title = html_lib.escape(spec.get("worked_example_title", "Worked example"))
    example_prompt = spec.get("worked_example_prompt_html", "")
    visual = spec.get("worked_example_visual_html", "")
    steps_html = "".join(
        '<li class="worked-step">'
        f'<div class="step-label">{html_lib.escape(step.get("label", "Step"))}</div>'
        f'<div class="step-content">{step.get("content_html", "")}</div>'
        f'<p>{html_lib.escape(step.get("explanation", ""))}</p>'
        '</li>'
        for step in spec.get("worked_steps", [])
    )
    return f'''<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<style>
  :root {{ --ink:#0f172a; --muted:#64748b; --brand:#4f46e5; --ok:#15803d;
    --border:#dbe3ef; --soft:#f6f8fc; --focus:#f59e0b; }}
  * {{ box-sizing:border-box; }}
  body {{ margin:0; padding:18px; color:var(--ink); background:var(--soft);
    font:16px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif; }}
  main {{ width:min(1180px,100%); margin:0 auto; }}
  .success {{ display:flex; gap:12px; align-items:center; margin-bottom:14px; padding:14px 18px;
    border:1px solid #bbf7d0; border-radius:14px; color:#166534; background:#f0fdf4;
    font-weight:800; font-size:1.05rem; }}
  .success-mark {{ display:grid; place-items:center; width:34px; height:34px; flex:0 0 auto;
    border-radius:50%; color:#fff; background:var(--ok); }}
  .worked-example {{ background:#fff; border:1px solid var(--border); border-radius:18px;
    padding:clamp(20px,3vw,34px); box-shadow:0 5px 18px rgba(15,23,42,.06); }}
  .kicker {{ margin:0 0 6px; color:var(--brand); font-size:.78rem; font-weight:850;
    letter-spacing:.08em; text-transform:uppercase; }}
  h1 {{ margin:0 0 8px; font-size:clamp(1.35rem,2.4vw,1.9rem); line-height:1.25; }}
  .component {{ color:var(--muted); margin-bottom:18px; }}
  .example-prompt {{ margin-bottom:18px; font-size:1.05rem; font-weight:650; }}
  .example-layout {{ display:grid; grid-template-columns:minmax(0,1.15fr) minmax(300px,.85fr);
    gap:20px; align-items:start; }}
  @media (max-width:860px) {{ .example-layout {{ grid-template-columns:1fr; }} }}
  .worked-visual {{ min-height:300px; display:grid; place-items:center; padding:18px;
    border:1px solid var(--border); border-radius:14px; background:#f8faff; overflow:hidden; }}
  .worked-visual > * {{ max-width:100%; }}
  .worked-visual svg {{ width:100%; height:auto; max-height:460px; }}
  .worked-visual .mathy, .step-content .mathy {{ font-family:Cambria,Georgia,serif; }}
  .worked-steps {{ list-style:none; margin:0; padding:0; display:grid; gap:10px; }}
  .worked-step {{ padding:13px 14px; border:1px solid var(--border); border-radius:12px;
    background:#fff; opacity:.62; transition:opacity .25s, box-shadow .25s, transform .25s; }}
  .worked-step.is-focused {{ opacity:1; box-shadow:0 0 0 3px rgba(245,158,11,.24);
    transform:translateX(-2px); }}
  .step-label {{ color:var(--brand); font-size:.72rem; font-weight:850; text-transform:uppercase;
    letter-spacing:.06em; }}
  .step-content {{ margin:3px 0; font-family:Cambria,Georgia,serif; font-size:1.12rem; font-weight:750; }}
  .worked-step p {{ margin:4px 0 0; color:#334155; }}
  @media (prefers-reduced-motion:reduce) {{ .worked-step {{ transition:none; }} }}
</style>
</head>
<body>
<main>
  <div class="success"><span class="success-mark">✓</span><span>{congrats}</span></div>
  <section class="worked-example" aria-labelledby="workedTitle">
    <p class="kicker">Visually supported worked example</p>
    <h1 id="workedTitle">{example_title}</h1>
    <div class="component"><strong>Core knowledge:</strong> {component}</div>
    <div class="example-prompt">{example_prompt}</div>
    <div class="example-layout">
      <div class="worked-visual">{visual}</div>
      <ol class="worked-steps">{steps_html}</ol>
    </div>
  </section>
</main>
<script>
  const steps = Array.from(document.querySelectorAll('.worked-step'));
  let active = 0;
  function focusStep(index) {{
    active = Math.max(0, Math.min(steps.length - 1, index));
    steps.forEach((step, i) => step.classList.toggle('is-focused', i === active));
  }}
  steps.forEach((step, index) => {{
    step.tabIndex = 0;
    step.addEventListener('mouseenter', () => focusStep(index));
    step.addEventListener('focus', () => focusStep(index));
  }});
  focusStep(0);
</script>
</body>
</html>'''


def assemble(spec, audio):
    """Fill the four-section player template with the spec and audio map.

    Args:
      spec: Validated four-section spec (title, scenes, steps, graph, widget, retry,
        gateLastStep, optional _feedback_model). Concepts/transfer render empty here.
      audio: {step_index_str: audio_data_url} narration map from build_audio_map.

    Returns:
      The complete standalone player HTML string (not written to disk).
    """
    template = TEMPLATE_PATH.read_text(encoding="utf-8")
    steps = [{"scene": s["scene"], "text": s["text"]} for s in spec["steps"]]
    repl = {
        "{{TITLE}}": spec.get("title", "Feedback"),
        "{{CONCEPTS_HTML}}": "",
        "{{TRANSFER_HTML}}": "",
        "{{SCENES_HTML}}": _scenes_html(spec["scenes"]),
        "{{STEPS_JSON}}": _json_for_script(steps),
        "{{GRAPH_JSON}}": _json_for_script(spec["graph"]),
        "{{WIDGET_JSON}}": _json_for_script(spec.get("widget", {"enabled": False, "scene": "", "js": ""})),
        "{{TRANSFER_JSON}}": _json_for_script({"enabled": False}),
        "{{RETRY_JSON}}": _json_for_script(spec["retry"]),
        "{{FEEDBACK_MODEL_JSON}}": _json_for_script(
            spec.get("_feedback_model", {"provider": "openai", "model": ""})
        ),
        "{{AUDIO_JSON}}": _json_for_script(audio),
        "{{GATE_JSON}}": "true" if spec.get("gateLastStep", True) else "false",
    }
    html = template
    for k, v in repl.items():
        html = html.replace(k, v)
    return html


def assemble_five_section(spec, audio, flow_config, template_path):
    """Render a five-section flow from its provider-specific player template.

    Overrides each scene's tag with the fixed Explore/First retry/Learn/Second retry/Reveal
    labels (on copies; `spec` is not mutated).

    Args:
      spec: Five-section spec (title, scenes s1-s5, steps, widget, retry1, retry2,
        student_response_text, optional _feedback_model).
      audio: {step_index_str: audio_data_url} narration map.
      flow_config: Player behavior flags embedded as FLOW_CONFIG (e.g. immediateCorrection,
        firstRetrySuccessMessage).
      template_path: Path to the provider-specific player template.

    Returns:
      The complete standalone player HTML string.
    """
    template = template_path.read_text(encoding="utf-8")
    scenes = [dict(scene) for scene in spec["scenes"]]
    fixed_tags = {
        "s1": "Explore", "s2": "First retry", "s3": "Learn",
        "s4": "Second retry", "s5": "Reveal",
    }
    for scene in scenes:
        scene["tag"] = fixed_tags.get(scene.get("id"), scene.get("tag", ""))
    # The host page already displays the selected option. Section 1 follows the deployed
    # OpenAI player: it uses the full stage for the mathematical meaning of the decisive
    # student fragment instead of repeating the entire response above the visualization.
    repl = {
        "{{TITLE}}": html_lib.escape(spec.get("title", "Feedback")),
        "{{SCENES_HTML}}": _scenes_html(scenes),
        "{{STEPS_JSON}}": _json_for_script(spec["steps"]),
        "{{WIDGET_JSON}}": _json_for_script(spec["widget"]),
        "{{RETRY1_JSON}}": _json_for_script(spec["retry1"]),
        "{{RETRY2_JSON}}": _json_for_script(spec["retry2"]),
        "{{FEEDBACK_MODEL_JSON}}": _json_for_script(spec.get("_feedback_model", {})),
        "{{AUDIO_JSON}}": _json_for_script(audio),
        "{{STUDENT_RESPONSE_TEXT_JSON}}": _json_for_script(spec["student_response_text"]),
        "{{FLOW_CONFIG_JSON}}": _json_for_script(flow_config),
    }
    html = template
    for key, value in repl.items():
        html = html.replace(key, value)
    return html


def assemble_claude(spec, audio):
    """Render the Claude five-section player (no immediate-correction gate) from `spec` and
    `audio`; returns the standalone HTML string.
    """
    return assemble_five_section(spec, audio, {
        "immediateCorrection": False,
        "firstRetrySuccessMessage": "You corrected the response on your first retry. Feedback complete.",
    }, CLAUDE_TEMPLATE_PATH)


def assemble_openai_five_section(spec, audio):
    """Render Version 1's player with only the inserted immediate-correction gate.

    Args:
      spec: Derived OpenAI five-section spec (scenes s1-s5, steps, graph, widget, retry1 as
        the immediate checkpoint, retry2 as the inherited retry, question_context,
        student_response_text). Not mutated.
      audio: {step_index_str: audio_data_url} narration map.

    Returns:
      The complete standalone player HTML string.
    """
    template = OPENAI_FIVE_SECTION_TEMPLATE_PATH.read_text(encoding="utf-8")
    repl = {
        "{{TITLE}}": spec.get("title", "Feedback"),
        "{{CONCEPTS_HTML}}": "",
        "{{TRANSFER_HTML}}": "",
        "{{SCENES_HTML}}": _scenes_html(spec["scenes"]),
        "{{STEPS_JSON}}": _json_for_script(spec["steps"]),
        "{{GRAPH_JSON}}": _json_for_script(spec["graph"]),
        "{{WIDGET_JSON}}": _json_for_script(spec.get("widget", _disabled_widget())),
        "{{TRANSFER_JSON}}": _json_for_script({"enabled": False}),
        "{{RETRY_JSON}}": _json_for_script(spec["retry2"]),
        "{{IMMEDIATE_RETRY_JSON}}": _json_for_script(spec["retry1"]),
        "{{QUESTION_CONTEXT_JSON}}": _json_for_script(spec.get("question_context", "")),
        "{{ORIGINAL_RESPONSE_JSON}}": _json_for_script(spec.get("student_response_text", "")),
        "{{FEEDBACK_MODEL_JSON}}": _json_for_script(
            spec.get("_feedback_model", {"provider": "openai", "model": ""})
        ),
        "{{AUDIO_JSON}}": _json_for_script(audio),
        "{{GATE_JSON}}": "true",
    }
    html = template
    for key, value in repl.items():
        html = html.replace(key, value)
    return html


def assemble_correct_player(spec, audio):
    """Render correct-response reinforcement with the same left/right player as errors.

    Wraps the compact correct-response spec in a one-scene four-section player spec (visuals
    disabled, reveal ungated) and delegates to assemble().

    Args:
      spec: Correct-response spec with congratulation, knowledge_component, display_html
        (given a default cue wrapper when it lacks one), narration, and title.
      audio: {"0": audio_data_url} narration map for the single scene.

    Returns:
      The complete standalone player HTML string.
    """
    congratulation = spec.get("congratulation", "").strip()
    if "congrat" not in congratulation.lower():
        congratulation = "Congratulations—you answered correctly."
    component = spec.get("knowledge_component", "Core knowledge").strip()
    display_html = spec.get("display_html", "").strip()
    if "data-cue-label" not in display_html:
        display_html = (
            '<div class="cue reveal" data-at=".35" data-cue-label="Core idea" style="--d:.25s">'
            + display_html + "</div>"
        )
    scene_html = (
        '<div class="correct-success cue reveal" data-at=".04" '
        'data-cue-label="Correct response" style="--d:0s">'
        '<span class="correct-success-mark">✓</span><strong>Congratulations—correct.</strong></div>'
        '<div class="correct-concept-card reveal" style="--d:.18s">'
        f'<div class="correct-component-title">{html_lib.escape(component)}</div>'
        f'{display_html}</div>'
    )
    player_spec = {
        "title": spec.get("title", "Correct response"),
        "scenes": [{"id": "s1", "tag": "Core knowledge", "html": scene_html}],
        "steps": [{"scene": "s1", "text": spec.get("narration", congratulation)}],
        "graph": _disabled_graph(),
        "widget": _disabled_widget(),
        "concepts": [],
        "retry": {
            "prompt": "", "answer_kind": "text", "accepted_answers": [],
            "canonical_answer": "", "numeric_answer": 0, "numeric_tolerance": 0,
            "partial_key_terms": [], "correct_feedback": "", "partial_feedback": "",
            "incorrect_feedback": "", "knowledge_component": component,
        },
        "gateLastStep": False,
    }
    return assemble(player_spec, audio)
