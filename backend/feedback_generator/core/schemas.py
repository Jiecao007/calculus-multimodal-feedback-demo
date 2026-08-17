"""All strict JSON schemas plus the OpenAI tool wrappers."""

# ---- strict tool schema --------------------------------------------------------------

SCENE_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "properties": {"id": {"type": "string"}, "tag": {"type": "string"}, "html": {"type": "string"}},
    "required": ["id", "tag", "html"],
}
STEP_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "properties": {
        "scene": {"type": "string"},
        "text": {"type": "string"},
    },
    "required": ["scene", "text"],
}
GRAPH_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "properties": {
        "enabled": {"type": "boolean"},
        "scene": {"type": "string"},
        "fn": {"type": "string"},
        "xLabel": {"type": "string"},
        "xMin": {"type": "number"}, "xMax": {"type": "number"},
        "yScale": {"type": "string", "enum": ["linear", "log"]},
        "yMin": {"type": "number"}, "yMax": {"type": "number"}, "logYMax": {"type": "number"},
        "wrongValue": {"type": "number"}, "wrongLabel": {"type": "string"}, "realLabel": {"type": "string"},
        "hasTrueLimit": {"type": "boolean"}, "trueLimitValue": {"type": "number"}, "trueLimitLabel": {"type": "string"},
        "sweepFrom": {"type": "number"}, "sweepTo": {"type": "number"},
    },
    "required": ["enabled", "scene", "fn", "xLabel", "xMin", "xMax", "yScale", "yMin", "yMax", "logYMax",
                 "wrongValue", "wrongLabel", "realLabel", "hasTrueLimit", "trueLimitValue", "trueLimitLabel",
                 "sweepFrom", "sweepTo"],
}
WIDGET_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "properties": {
        "enabled": {"type": "boolean"},
        "scene": {"type": "string"},
        "js": {"type": "string"},
    },
    "required": ["enabled", "scene", "js"],
}
CONCEPT_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "properties": {
        "id": {"type": "string"},
        "label": {"type": "string"},
        "title": {"type": "string"},
        "body_html": {"type": "string"},
        "reveal_only": {"type": "boolean"},
    },
    "required": ["id", "label", "title", "body_html", "reveal_only"],
}
RETRY_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "properties": {
        "prompt": {"type": "string"},
        "answer_kind": {"type": "string", "enum": ["text", "numeric"]},
        "accepted_answers": {"type": "array", "items": {"type": "string"}},
        "canonical_answer": {"type": "string"},
        "numeric_answer": {"type": "number"},
        "numeric_tolerance": {"type": "number"},
        "partial_key_terms": {"type": "array", "items": {"type": "string"}},
        "correct_feedback": {"type": "string"},
        "partial_feedback": {"type": "string"},
        "incorrect_feedback": {"type": "string"},
        "knowledge_component": {"type": "string"},
    },
    "required": ["prompt", "answer_kind", "accepted_answers", "canonical_answer",
                 "numeric_answer", "numeric_tolerance", "partial_key_terms",
                 "correct_feedback", "partial_feedback", "incorrect_feedback",
                 "knowledge_component"],
}
IMMEDIATE_CORRECTION_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "properties": {
        "prompt_html": {"type": "string"},
        "retry": RETRY_SCHEMA,
    },
    "required": ["prompt_html", "retry"],
}
CORE_DIAGNOSIS_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "properties": {
        "response_reading": {"type": "string"},
        "productive_part": {"type": "string"},
        "first_decisive_mismatch": {"type": "string"},
        "teaching_hinge": {"type": "string"},
        "why_it_changes_reasoning": {"type": "string"},
        "target_reasoning": {"type": "string"},
        "inference_boundary": {"type": "string"},
    },
    "required": ["response_reading", "productive_part", "first_decisive_mismatch",
                 "teaching_hinge", "why_it_changes_reasoning", "target_reasoning",
                 "inference_boundary"],
}
CORE_VISUAL_PLAN_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "properties": {
        "engine": {"type": "string", "enum": ["graph", "widget"]},
        "scene": {"type": "string", "enum": ["s1", "s2", "s4"]},
        "role": {"type": "string", "enum": ["diagnostic", "worked_example", "reveal"]},
        "base_representation": {"type": "string"},
        "exact_givens": {"type": "array", "items": {"type": "string"}},
        "target_relationship": {"type": "string"},
        "primary_interaction": {"type": "string"},
        "live_readouts": {"type": "array", "items": {"type": "string"}},
        "student_overlay": {"type": "string"},
        "student_response_semantics": {"type": "string"},
        "student_response_visual_anchor": {"type": "string"},
        "comparison_evidence": {"type": "string"},
        "pre_reveal_boundary": {"type": "string"},
        "reveal_resolution": {"type": "string"},
        "mathematical_invariants": {"type": "array", "items": {"type": "string"}},
        "collision_strategy": {"type": "string"},
    },
    "required": ["engine", "scene", "role", "base_representation", "exact_givens",
                 "target_relationship", "primary_interaction", "live_readouts",
                 "student_overlay", "student_response_semantics",
                 "student_response_visual_anchor", "comparison_evidence",
                 "pre_reveal_boundary", "reveal_resolution",
                 "mathematical_invariants", "collision_strategy"],
}
CORE_SCENE_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "properties": {
        "id": {"type": "string", "enum": ["s1", "s2", "s3", "s4"]},
        "tag": {"type": "string"},
        "purpose": {"type": "string"},
        "visible_content": {"type": "string"},
        "narration": {"type": "string"},
    },
    "required": ["id", "tag", "purpose", "visible_content", "narration"],
}
CORE_BLUEPRINT_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "properties": {
        "title": {"type": "string"},
        "source_facts": {"type": "array", "items": {"type": "string"}},
        "diagnosis": CORE_DIAGNOSIS_SCHEMA,
        "retry_question": {"type": "string"},
        "retry": RETRY_SCHEMA,
        "reveal_answer": {"type": "string"},
        "visual_plan": CORE_VISUAL_PLAN_SCHEMA,
        "scenes": {
            "type": "array", "items": CORE_SCENE_SCHEMA,
            "minItems": 4, "maxItems": 4,
        },
        "concepts": {
            "type": "array", "items": CONCEPT_SCHEMA,
            "minItems": 1, "maxItems": 3,
        },
    },
    "required": ["title", "source_facts", "diagnosis", "retry_question", "retry",
                 "reveal_answer", "visual_plan", "scenes", "concepts"],
}
TRANSFER_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "properties": {
        "enabled": {"type": "boolean"},
        "question_html": {"type": "string"},
        "answer_kind": {"type": "string", "enum": ["text", "numeric"]},
        "accepted_answers": {"type": "array", "items": {"type": "string"}},
        "canonical_answer": {"type": "string"},
        "numeric_answer": {"type": "number"},
        "numeric_tolerance": {"type": "number"},
        "placeholder": {"type": "string"},
        "correct_feedback": {"type": "string"},
        "incorrect_feedback": {"type": "string"},
        "knowledge_reminder": {"type": "string"},
    },
    "required": ["enabled", "question_html", "answer_kind", "accepted_answers",
                 "canonical_answer", "numeric_answer", "numeric_tolerance", "placeholder",
                 "correct_feedback", "incorrect_feedback", "knowledge_reminder"],
}
CORRECT_FEEDBACK_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "properties": {
        "title": {"type": "string"},
        "congratulation": {"type": "string"},
        "knowledge_component": {"type": "string"},
        "display_html": {"type": "string"},
        "narration": {"type": "string"},
    },
    "required": ["title", "congratulation", "knowledge_component",
                 "display_html", "narration"],
}
SPEC_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "properties": {
        "title": {"type": "string"},
        "scenes": {"type": "array", "items": SCENE_SCHEMA, "minItems": 4},
        "steps": {"type": "array", "items": STEP_SCHEMA, "minItems": 4},
        "graph": GRAPH_SCHEMA,
        "widget": WIDGET_SCHEMA,
        "concepts": {
            "type": "array", "items": CONCEPT_SCHEMA,
            "maxItems": 3,
        },
        "retry": RETRY_SCHEMA,
        "gateLastStep": {"type": "boolean"},
    },
    "required": ["title", "scenes", "steps",
                 "graph", "widget", "concepts", "retry", "gateLastStep"],
}
CLAUDE_SCENE_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "properties": {
        "id": {"type": "string", "enum": ["s1", "s2", "s3", "s4", "s5"]},
        "tag": {"type": "string"},
        "html": {"type": "string"},
    },
    "required": ["id", "tag", "html"],
}
CLAUDE_STEP_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "properties": {
        "scene": {"type": "string", "enum": ["s1", "s2", "s3", "s4", "s5"]},
        "text": {"type": "string"},
    },
    "required": ["scene", "text"],
}
CLAUDE_SPEC_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "properties": {
        "flow_version": {"type": "string", "enum": ["claude_two_retry_v1"]},
        "title": {"type": "string"},
        "student_response_text": {"type": "string"},
        "student_response_html": {"type": "string"},
        "scenes": {
            "type": "array", "items": CLAUDE_SCENE_SCHEMA,
            "minItems": 5, "maxItems": 5,
        },
        "steps": {
            "type": "array", "items": CLAUDE_STEP_SCHEMA,
            "minItems": 5, "maxItems": 5,
        },
        "graph": GRAPH_SCHEMA,
        "widget": WIDGET_SCHEMA,
        "retry1": RETRY_SCHEMA,
        "retry2": RETRY_SCHEMA,
    },
    "required": [
        "flow_version", "title", "student_response_text", "student_response_html",
        "scenes", "steps", "graph", "widget", "retry1", "retry2",
    ],
}
PRESENTATION_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "properties": {
        "scenes": {
            "type": "array", "items": SCENE_SCHEMA,
            "minItems": 4, "maxItems": 4,
        },
        "graph": GRAPH_SCHEMA,
        "widget": WIDGET_SCHEMA,
    },
    "required": ["scenes", "graph", "widget"],
}

TOOL = {
    "name": "emit_feedback_spec",
    "description": "Emit the complete spec for the interactive feedback video.",
    "strict": True,
    "input_schema": SPEC_SCHEMA,
}
CLAUDE_TOOL = {
    "name": "emit_claude_feedback_spec",
    "description": "Emit the complete five-section, two-retry Claude feedback spec.",
    # Anthropic's compiled strict grammar exceeds the service limit once two complete
    # retry rubrics are included. Keep the schema for guidance and enforce it locally.
    "strict": False,
    "input_schema": CLAUDE_SPEC_SCHEMA,
}


# ======================================================================================
# 1b. Multi-agent pipeline (Stage 1 diagnosis + Stage 2 four-agent fan-out)
#
# A provider-agnostic staged pipeline that mirrors Multi-agent.md:
#   Stage 1 (Diagnosis) — one strong CORE_BLUEPRINT_SCHEMA blueprint, produced either as a
#                         single strong call or as Best-of-N generators + one Judge.
#   Stage 2 (Sections)  — a true parallel fan-out: four independent section agents
#                         (Mistake / Rule+Example / Apply / Reveal) plus one visual worker,
#                         each free to run on OpenAI or Anthropic, independently of Stage 1.
# The fan-out re-emits the exact `presentation` object shape that render_presentation_openai
# produces, so _normalize_presentation / _assemble_layered_spec / validate_spec / assemble are
# reused unchanged. Only the blueprint (Stage 1) receives images; Stage 2 relies on the
# blueprint's transcribed source_facts, exactly like the OpenAI layered path.
# ======================================================================================

SECTION_OUTPUT_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "properties": {"tag": {"type": "string"}, "html": {"type": "string"}},
    "required": ["tag", "html"],
}
VISUAL_OUTPUT_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "properties": {"graph": GRAPH_SCHEMA, "widget": WIDGET_SCHEMA},
    "required": ["graph", "widget"],
}
JUDGE_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "properties": {
        "best_index": {"type": "integer"},
        "reason": {"type": "string"},
    },
    "required": ["best_index", "reason"],
}
