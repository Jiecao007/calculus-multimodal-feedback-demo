"""
Convert the calc1 problem-bank Excel + KSA-description Excel into a single
JSON file that the React app consumes.

The problem-bank stores each problem as inline XML (custom DSL) inside one
spreadsheet column. We extract:
  - id (uuid)
  - difficulty
  - ksa code (XML attr "primary") + ksa uuid (column 2) + human description
  - the question text  (with <m>...</m> rewritten to $...$ for KaTeX)
  - choices (label + explanation + isCorrect)

Run:
    python3 scripts/build_questions.py
"""

import html
import json
import os
import re
from pathlib import Path

import openpyxl
from xml.etree import ElementTree as ET


HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
PROBLEM_XLSX = HERE / "calc1_problems.xlsx"
KSA_XLSX = HERE / "ksa_descriptions.xlsx"
OUT_PATH = ROOT / "frontend" / "src" / "data" / "questions.json"


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------
def collapse_ws(s: str) -> str:
    return re.sub(r"\s+", " ", (s or "")).strip()


def render_math(node: ET.Element) -> str:
    """Recursively render an XML node to plain text + $...$ math."""
    parts: list[str] = []

    def walk(el: ET.Element) -> None:
        tag = el.tag.lower()
        if tag == "m":
            inner = "".join(el.itertext()).strip()
            if inner:
                parts.append(f"${inner}$")
        elif tag in ("p", "question", "label", "explanation", "choice", "choices"):
            if el.text:
                parts.append(el.text)
            for child in el:
                walk(child)
                if child.tail:
                    parts.append(child.tail)
        else:
            if el.text:
                parts.append(el.text)
            for child in el:
                walk(child)
                if child.tail:
                    parts.append(child.tail)

    walk(node)
    return collapse_ws("".join(parts))


def first_child(el: ET.Element, name: str):
    for c in el:
        if c.tag.lower() == name.lower():
            return c
    return None


def all_children(el: ET.Element, name: str):
    return [c for c in el if c.tag.lower() == name.lower()]


def parse_problem(raw: str):
    """Return dict or None if the problem is empty / a stub."""
    if not raw:
        return None
    raw = raw.strip()
    if not raw.startswith("<"):
        return None
    try:
        root = ET.fromstring(raw)
    except ET.ParseError:
        # Some entries have `<choice correct="false">` without indentation
        # closure mismatch; try wrapping
        try:
            root = ET.fromstring(f"<wrap>{raw}</wrap>")
            root = root[0] if len(root) else None
            if root is None:
                return None
        except ET.ParseError:
            return None

    qnode = first_child(root, "question")
    choices_node = first_child(root, "Choices") or first_child(root, "choices")
    if qnode is None or choices_node is None:
        return None

    question_text = render_math(qnode)
    if not question_text or "Todo" in question_text:
        return None

    options = []
    correct_index = -1
    for idx, ch in enumerate(all_children(choices_node, "choice")):
        label_node = first_child(ch, "label")
        expl_node = first_child(ch, "explanation")
        label = render_math(label_node) if label_node is not None else ""
        explanation = render_math(expl_node) if expl_node is not None else ""
        if not label and not explanation:
            continue
        is_correct = (ch.attrib.get("correct", "").lower() == "true")
        if is_correct:
            correct_index = len(options)
        options.append({
            "label": label,
            "explanation": explanation,
        })

    if len(options) < 2 or correct_index < 0:
        return None

    ksas_node = first_child(root, "KSAs")
    primary_ksa = ksas_node.attrib.get("primary") if ksas_node is not None else None
    if primary_ksa and primary_ksa.lower() == "todo":
        primary_ksa = None

    return {
        "uuid": root.attrib.get("uuid"),
        "difficulty": root.attrib.get("difficulty", "medium"),
        "primaryKSA": primary_ksa,
        "question": question_text,
        "options": options,
        "correctIndex": correct_index,
    }


# ---------------------------------------------------------------------------
# main
# ---------------------------------------------------------------------------
def load_ksa_descriptions():
    wb = openpyxl.load_workbook(KSA_XLSX, data_only=True)
    ws = wb.active
    out = {}
    for row in ws.iter_rows(values_only=True):
        if not row or not row[0]:
            continue
        uuid = str(row[0]).strip()
        desc = collapse_ws(str(row[1] or ""))
        if uuid == "8b62dcb7-ec59-4fa4-9bcc-080a39dbe436":  # header sentinel
            continue
        if desc and desc.lower() != "description":
            out[uuid] = desc
    return out


CATEGORY_BY_PREFIX = {
    "1": "Functions",
    "2": "Limits & Continuity",
    "3": "Derivative Definition",
    "4": "Differentiation Rules",
    "5": "Applications of Derivatives",
    "6": "Integrals",
}


def derive_category(primary_ksa: str | None, question_text: str, ksa_desc: str | None) -> str:
    """Short top-level topic label based on KSA top-level prefix or keywords."""
    if primary_ksa:
        cleaned = primary_ksa.replace("KSA", "").strip()
        prefix = cleaned.split(".")[0] if cleaned else ""
        if prefix in CATEGORY_BY_PREFIX:
            return CATEGORY_BY_PREFIX[prefix]
    sample = (question_text + " " + (ksa_desc or "")).lower()
    keyword_map = [
        ("Limits & Continuity", ["limit", "continuous", "continuity"]),
        ("Differentiation Rules", ["chain rule", "product rule", "quotient rule", "differentiat"]),
        ("Applications of Derivatives", ["extrema", "concavity", "inflection", "critical point", "related rates", "linearization"]),
        ("Derivative Definition", ["derivative", "tangent line"]),
        ("Integrals", ["integral", "antideriv"]),
        ("Trigonometry", ["sin", "cos", "tan", "radian"]),
        ("Functions", ["function", "domain", "range", "intercept"]),
    ]
    for label, keys in keyword_map:
        if any(k in sample for k in keys):
            return label
    return "Calculus"


def difficulty_to_score(d: str) -> int:
    return {"easy": 1, "medium": 2, "hard": 3}.get((d or "").lower(), 1)


def main():
    ksa_map = load_ksa_descriptions()
    print(f"Loaded {len(ksa_map)} KSA descriptions")

    wb = openpyxl.load_workbook(PROBLEM_XLSX, data_only=True)
    ws = wb.active

    problems = []
    skipped = 0
    for row in ws.iter_rows(min_row=2, values_only=True):
        content = row[0]
        ksa_uuid = (row[1] or "").strip() if row[1] else None
        problem_uuid = row[2]

        parsed = parse_problem(content)
        if parsed is None:
            skipped += 1
            continue

        ksa_desc = ksa_map.get(ksa_uuid) if ksa_uuid else None
        parsed["id"] = problem_uuid or parsed["uuid"]
        parsed["ksaUuid"] = ksa_uuid
        parsed["ksaDescription"] = ksa_desc
        parsed["topic"] = derive_category(parsed["primaryKSA"], parsed["question"], ksa_desc)
        parsed["skill"] = ksa_desc or parsed.get("primaryKSA") or "Calculus skill"
        parsed["difficultyStars"] = difficulty_to_score(parsed["difficulty"])
        problems.append(parsed)

    print(f"Parsed {len(problems)} problems (skipped {skipped})")

    # Curate: prioritise problems that have a KSA description (more pedagogical
    # context) and aren't trivially short. Cap to keep the bundle reasonable.
    def score(p):
        s = 0
        if p.get("ksaDescription"):
            s += 5
        s += min(len(p["question"]), 200) / 50
        s += sum(1 for o in p["options"] if o["explanation"]) * 0.5
        return s

    problems.sort(key=score, reverse=True)
    curated = problems[:200]

    # Re-shuffle a deterministic seed-style order for variety: alternate by topic
    by_topic: dict[str, list] = {}
    for p in curated:
        by_topic.setdefault(p["topic"], []).append(p)

    interleaved = []
    while any(by_topic.values()):
        for k in list(by_topic.keys()):
            if by_topic[k]:
                interleaved.append(by_topic[k].pop(0))

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    with OUT_PATH.open("w") as f:
        json.dump(interleaved, f, ensure_ascii=False, indent=2)

    size_kb = os.path.getsize(OUT_PATH) / 1024
    print(f"Wrote {len(interleaved)} problems → {OUT_PATH} ({size_kb:.1f} KB)")


if __name__ == "__main__":
    main()
