"""Claude five-section authoring pipeline."""

import json

from core.config import ANTHROPIC_MODEL
from core.prompts import CLAUDE_SYSTEM_PROMPT
from core.schemas import CLAUDE_TOOL
from core.llm import _user_text


def author_spec(question, answer, response, qtype, options, knowledge_points=None,
                include_transfer_practice=False, current_unit="", teaching_trajectory=None,
                model=None, api_key=None, base_url=None, images=None,
                shared_worked_example=""):
    """Call Claude (Anthropic native API) to author the feedback spec.

    One paid Anthropic streaming call (adaptive thinking, high effort, 16k max tokens) with
    a forced tool choice; labeled base64 images are appended to the user message.

    Args:
      question / answer / response / qtype / options: The item and student response.
      knowledge_points / include_transfer_practice / current_unit / teaching_trajectory:
        Optional source context, as in _source_payload.
      model: Anthropic model id, or None for ANTHROPIC_MODEL.
      api_key: API key, or None for the SDK environment default.
      base_url: Anthropic-compatible base URL, or None for the official endpoint.
      images: [{"field", "label", "data_url"}] source images, or None.
      shared_worked_example: Cached worked-example fragment, or "".

    Returns:
      The raw five-section spec dict from the forced tool call (normalized and validated by
      the caller).

    Raises:
      RuntimeError: When Claude answers without the feedback-spec tool call.
    """
    import anthropic
    client_args = {}
    if api_key:
        client_args["api_key"] = api_key
    if base_url:
        client_args["base_url"] = base_url
    client = anthropic.Anthropic(**client_args)
    user_text = _user_text(question, answer, response, qtype, options, knowledge_points, images,
                           include_transfer_practice=include_transfer_practice,
                           current_unit=current_unit, teaching_trajectory=teaching_trajectory,
                           shared_worked_example=shared_worked_example)
    user_content = [{"type": "text", "text": user_text}]
    for image in images or []:
        header, encoded = image["data_url"].split(",", 1)
        media_type = header.removeprefix("data:").split(";", 1)[0]
        user_content.extend([
            {"type": "text", "text": f"Source image: {image['label']} (field: {image['field']})."},
            {
                "type": "image",
                "source": {"type": "base64", "media_type": media_type, "data": encoded},
            },
        ])
    # Anthropic accepts a narrower JSON Schema subset than OpenAI Structured Outputs.
    # Keep the same fields, but leave multi-item cardinality enforcement to validate_spec.
    anthropic_tool = json.loads(json.dumps(CLAUDE_TOOL))

    def strip_unsupported_cardinality(node):
        """Remove maxItems (and minItems beyond 0/1) from the schema copy in place, recursively."""
        if isinstance(node, dict):
            if node.get("minItems") not in (None, 0, 1):
                node.pop("minItems")
            node.pop("maxItems", None)
            for value in node.values():
                strip_unsupported_cardinality(value)
        elif isinstance(node, list):
            for value in node:
                strip_unsupported_cardinality(value)

    strip_unsupported_cardinality(anthropic_tool)
    with client.messages.stream(
        model=model or ANTHROPIC_MODEL,
        max_tokens=16000,
        thinking={"type": "adaptive"},
        output_config={"effort": "high"},
        system=CLAUDE_SYSTEM_PROMPT,
        tools=[anthropic_tool],
        tool_choice={"type": "tool", "name": "emit_claude_feedback_spec"},
        messages=[{"role": "user", "content": user_content}],
    ) as stream:
        msg = stream.get_final_message()
    for block in msg.content:
        if block.type == "tool_use" and block.name == "emit_claude_feedback_spec":
            return block.input
    raise RuntimeError("Claude did not return the feedback spec tool call.")
