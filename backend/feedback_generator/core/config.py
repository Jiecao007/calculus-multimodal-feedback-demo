"""Constants, paths, env helpers, and the tiny .env reader."""

import base64
import binascii
import json
import os
import re
from pathlib import Path

MODEL = "gpt-5.5"
ANTHROPIC_MODEL = "claude-opus-5"
# Anchor to feedback_generator/ (this module lives one level down in core/): the HTML
# templates and prompt .txt files sit beside the CLI entry, not beside this file.
HERE = Path(__file__).resolve().parent.parent
PROJECT_ROOT = HERE.parent
TEMPLATE_PATH = HERE / "feedback_template.html"
CLAUDE_PROMPT_PATH = HERE / "claude_system_prompt.txt"
CLAUDE_TEMPLATE_PATH = HERE / "claude_feedback_template.html"
OPENAI_FIVE_SECTION_TEMPLATE_PATH = HERE / "openai_five_section_template.html"
OPENAI_IMMEDIATE_CORRECTION_PROMPT_PATH = HERE / "openai_immediate_correction_prompt.txt"
IMAGE_DATA_URL = re.compile(
    r"^data:(image/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=\r\n]+)$",
    re.IGNORECASE,
)
MAX_IMAGE_BYTES = 4 * 1024 * 1024
MAX_TOTAL_IMAGE_BYTES = 12 * 1024 * 1024


def load_cli_images(images_json):
    """Load the server-created image manifest without placing base64 data in argv.

    Args:
      images_json: Path to a JSON file containing a list of {field, label, data_url}
        entries, or None/"" to skip (returns []).

    Returns:
      List of validated {"field": str, "label": str, "data_url": str} dicts, where each
      data_url is a base64 image data URL (png/jpeg/webp/gif). Field is truncated to 120
      chars and label to 1000 chars.

    Raises:
      ValueError: If the manifest is not a list, an entry is missing field/label/data_url,
        the base64 payload is invalid, an image exceeds 4 MB, or all images together
        exceed 12 MB.
    """
    if not images_json:
        return []
    raw = json.loads(Path(images_json).read_text(encoding="utf-8"))
    if not isinstance(raw, list):
        raise ValueError("The feedback image manifest must contain a list.")
    images = []
    total_bytes = 0
    for item in raw:
        if not isinstance(item, dict):
            raise ValueError("Each feedback image must include field, label, and data_url.")
        field = str(item.get("field", "")).strip()[:120]
        label = str(item.get("label", "")).strip()[:1000]
        data_url = str(item.get("data_url", "")).strip()
        match = IMAGE_DATA_URL.fullmatch(data_url)
        if not field or not label or not match:
            raise ValueError("A feedback image manifest entry is incomplete or invalid.")
        try:
            image_bytes = base64.b64decode(match.group(2), validate=True)
        except (binascii.Error, ValueError) as exc:
            raise ValueError("A feedback image contains invalid base64 data.") from exc
        if not image_bytes or len(image_bytes) > MAX_IMAGE_BYTES:
            raise ValueError("Each feedback image must be between 1 byte and 4 MB.")
        total_bytes += len(image_bytes)
        if total_bytes > MAX_TOTAL_IMAGE_BYTES:
            raise ValueError("Feedback images must total no more than 12 MB.")
        images.append({"field": field, "label": label, "data_url": data_url})
    return images


def _env_number(name, default, cast=float):
    """Read env var `name` as a number via `cast` (default float), falling back to `default`."""
    try:
        return cast(os.environ.get(name, default))
    except (TypeError, ValueError):
        return cast(default)


def load_dotenv(path=".env"):
    """Tiny .env reader (tolerates spaces around '=' and quoted values).

    Args:
      path: Path to the .env file. Defaults to ".env" in the current directory.

    Returns:
      Dict of {key: value} pairs from the file, with surrounding quotes stripped from
      values. Returns {} when the file does not exist. Does NOT modify os.environ.
    """
    p = Path(path)
    if not p.exists():
        return {}
    out = {}
    for line in p.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        out[k.strip()] = v.strip().strip('"').strip("'")
    return out
