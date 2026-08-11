"""Build the 25-item derivative learning-by-doing set used by the React app.

The source problem bank stores questions as XML strings inside JSON. This
script selects the instructional sequence reviewed in
``question_previews/chapter3_2_core_25_preview.html`` and converts it into the
small JSON schema consumed by the student-facing application.
"""

from __future__ import annotations

import html
import json
import re
from pathlib import Path
from xml.etree import ElementTree as ET


ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "scripts" / "chapter3.1-3.5.json"
OUTPUT = ROOT / "src" / "data" / "learningByDoingQuestions.json"


KSA_DESCRIPTIONS = {
    "KSA3.2.1": "Explain the difference between the average rate of change and the instantaneous rate of change.",
    "KSA3.2.3": "Find the derivative at a point as the limit of a difference quotient.",
    "KSA3.2.4": "Relate the slope of a tangent line to the instantaneous rate of change.",
    "KSA3.2.5": "Estimate the slope of a tangent line.",
    "KSA3.3.1": "Find the derivative function of a given function using the limit definition.",
    "KSA3.3.2": "Identify the graph of a derivative function.",
}


SECTIONS = [
    {
        "chapter": "Chapter 3.1",
        "title": "The tangent problem",
        "items": [
            ("223acb6f-92d9-4a63-9582-08d061864f02", "mcq", "Choose intervals approaching the target input from both sides."),
            ("3701440f-1c00-4959-8a50-897222e97cd6", "mcq", "Estimate instantaneous rate from a tangent-line slope."),
            ("8e566fd8-f8f4-401a-8ec2-a5976d75072f", "mcq", "Interpret instantaneous rate as tangent-line slope."),
            ("a03cba43-4904-45cb-b1ce-915281df5943", "mcq", "Recognize secant lines approaching a tangent line."),
            ("1aa33cbb-b591-417f-920a-76e649948fbb", "mcq", "Represent a derivative at a point with a difference-quotient limit."),
        ],
    },
    {
        "chapter": "Chapter 3.2",
        "title": "From one slope to a derivative function",
        "items": [
            ("e2f98401-ff7b-400f-8f38-8f4b2ae2a379", "mcq", "Connect a tangent slope from two line points to a derivative value."),
            ("b6ed4547-b4a0-4f52-b6de-8fff61cdaf5c", "mcq", "Combine pointwise tangent slopes into the graph of the derivative."),
            ("1f80a075-c070-453d-81fd-ca0bbb5baf3d", "explanation", "Explain the meaning of a constant derivative function."),
        ],
    },
    {
        "chapter": "Chapter 3.2",
        "title": "Build the difference quotient",
        "items": [
            ("d5663867-f25a-4ef5-89ae-db628c4c11fc", "mcq", "Construct f(x+h) by replacing every occurrence of x."),
            ("3d13d132-da80-4fd8-872b-d5e12f0f7d5a", "mcq", "Preserve parentheses when subtracting f(x)."),
            ("f56fbd44-a702-43b8-997e-7f1c79de6fa3", "mcq", "Write and interpret the numerator f(x+h)-f(x)."),
            ("740ab5b9-bd34-4358-908f-3a0fa89422d4", "mcq", "Assemble the complete difference quotient by dividing the output change by h."),
        ],
    },
    {
        "chapter": "Chapter 3.2",
        "title": "Find derivative functions from limits",
        "items": [
            ("5dec06e8-003c-4517-9176-49e893a94a5e", "mcq", "Represent the derivative function of a constant."),
            ("75db8e7e-99b9-42b8-908f-74d10e534f59", "mcq", "Construct the derivative function of a linear function."),
            ("12338227-cbe5-4d64-8519-5edcf199fd45", "mcq", "Factor and cancel h before evaluating the derivative limit."),
            ("05dea7d4-81bb-4936-8f39-a17fb8723d63", "explanation", "Complete a quadratic derivative-function derivation."),
        ],
    },
    {
        "chapter": "Chapter 3.2",
        "title": "Interpret the graph of f'",
        "items": [
            ("f7e1d7c0-38ff-42da-aa9f-b25c46b3969c", "mcq", "Connect zeros of f' with horizontal tangents of f."),
            ("a06a28e4-7fe4-4927-89ab-952233d7fc01", "mcq", "Use extrema and monotonicity to identify the graph of f'."),
            ("fab1ef72-060a-4754-94d6-381748f069ef", "mcq", "Recognize that vertical translation does not change a derivative."),
            ("b214de68-d4a8-4705-a591-11f1254640c4", "mcq", "Infer a possible graph of f from the graph of f'."),
        ],
    },
    {
        "chapter": "Chapter 3.2 review",
        "title": "Supplementary practice",
        "items": [
            ("eaf20c61-448d-4f31-8221-53c5b0b1582f", "explanation", "Transfer f(x+h) substitution to a new polynomial."),
            ("f998654a-3f54-49e1-88eb-1f3832ef28a1", "mcq", "Identify factoring h as the next valid limit step."),
            ("2c5cde43-7b93-4840-8352-92c6a7d294b9", "mcq", "Interpret a derivative value as instantaneous velocity."),
            ("f20c54c5-17aa-4548-aea1-66f5242a127f", "mcq", "Connect leveling out with a zero tangent slope."),
            ("ce032b8b-cbed-4df4-b20f-1dd942f05f96", "mcq", "Compare positive derivative values using relative rates."),
        ],
    },
]


PROMPT_ADDONS = {
    "1f80a075-c070-453d-81fd-ca0bbb5baf3d": "Respond in 1–2 sentences. State what remains constant and what that says about the original function.",
    "05dea7d4-81bb-4936-8f39-a17fb8723d63": "Complete the expression, then explain why the common h factor must be canceled before h approaches 0.",
    "eaf20c61-448d-4f31-8221-53c5b0b1582f": "Show the substitution of x+h for every occurrence of x, then simplify.",
}


# The two ShortAnswer entries retain their source UUID, KSA, stem construct, and
# correct answer but use misconception-based choices so the activity contains only
# three constructed responses. The native 2.1 MCQ receives enough tangent-line
# information to avoid requiring an untaught differentiation rule.
MCQ_OVERRIDES = {
    "3701440f-1c00-4959-8a50-897222e97cd6": {
        "question": (
            "From the graph, which estimate for the instantaneous rate of change "
            "at $x=4$ correctly uses two points on the tangent line?"
        ),
        "correctIndex": 0,
        "options": [
            {
                "label": "$2$, because $\\dfrac{9-7}{5-4}=2$.",
                "explanation": (
                    "Correct. The tangent line passes near $(4,7)$ and $(5,9)$, so its slope is "
                    "$\\dfrac{\\text{rise}}{\\text{run}}=\\dfrac{9-7}{5-4}=2$."
                ),
            },
            {
                "label": "$\\dfrac{1}{2}$, because $\\dfrac{5-4}{9-7}=\\dfrac{1}{2}$.",
                "explanation": (
                    "This reverses the slope ratio. Slope is vertical change divided by horizontal "
                    "change, so use $(9-7)/(5-4)$, not its reciprocal."
                ),
            },
            {
                "label": "$7$, because the tangent point is $(4,7)$.",
                "explanation": (
                    "$7$ is the function value at $x=4$, not a rate of change. A slope requires "
                    "changes between two points on the tangent line."
                ),
            },
            {
                "label": "$9$, because the tangent line also passes near $(5,9)$.",
                "explanation": (
                    "$9$ is another $y$-coordinate, not the slope. Use both points to calculate "
                    "rise over run."
                ),
            },
        ],
    },
    "e2f98401-ff7b-400f-8f38-8f4b2ae2a379": {
        "question": (
            "The tangent line to the graph of $f$ at $P=(3,9)$ also passes through "
            "$Q=(4,15)$. What is $f'(3)$?"
        ),
        "instructionalAdaptation": (
            "Two-point tangent-line context added so the item assesses the connection "
            "between tangent slope and derivative value without requiring a derivative rule."
        ),
        "feedbackRevision": "two-point-tangent-v2",
        "correctIndex": 1,
        "options": [
            {
                "label": "$3$",
                "explanation": (
                    "$3$ is the input where the tangent is drawn. The tangent slope is "
                    "$\dfrac{15-9}{4-3}=6$, and that slope equals $f'(3)$."
                ),
            },
            {
                "label": "$6$",
                "explanation": (
                    "Correct. The tangent slope is $\dfrac{15-9}{4-3}=6$. Because a derivative "
                    "value is the tangent-line slope at the same input, $f'(3)=6$."
                ),
            },
            {
                "label": "$9$",
                "explanation": (
                    "$9$ is the function value at the tangent point $P=(3,9)$, not the slope. "
                    "Using $P$ and $Q$ gives tangent slope $6$, so $f'(3)=6$."
                ),
            },
        ],
    },
    "f7e1d7c0-38ff-42da-aa9f-b25c46b3969c": {
        "question": (
            "The graph of $f(x)$ has horizontal tangent lines at $x=-1$ and $x=3$. "
            "How many $x$-intercepts will the graph of $f'(x)$ have?"
        ),
        "correctIndex": 2,
        "options": [
            {
                "label": "$0$",
                "explanation": (
                    "A horizontal tangent has slope $0$, so each horizontal tangent produces "
                    "an $x$-intercept of $f'(x)$."
                ),
            },
            {
                "label": "$1$",
                "explanation": (
                    "There are two distinct horizontal tangents, at $x=-1$ and $x=3$, so both "
                    "give zeros of $f'(x)$."
                ),
            },
            {
                "label": "$2$",
                "explanation": (
                    "Correct. At $x=-1$ and $x=3$, the tangent slope is $0$, so $f'(-1)=0$ "
                    "and $f'(3)=0$. Thus $f'$ has two $x$-intercepts."
                ),
            },
            {
                "label": "$3$",
                "explanation": (
                    "Count the locations where the tangent to $f$ is horizontal, not all visible "
                    "turns or axis crossings. Only $x=-1$ and $x=3$ qualify."
                ),
            },
        ],
    },
}


# These native MCQs were authored as follow-ups in the source courseware, where
# the function appeared in the preceding item. Restore that one line of context
# so each question is self-contained in this independently assembled sequence.
NATIVE_CONTEXT_QUESTIONS = {
    "d5663867-f25a-4ef5-89ae-db628c4c11fc": (
        "For $f(x)=x^2-5x$, to find $f'(x)$ using the limit definition, "
        "we first need $f(x+h)=\\underline{\\phantom{XXXXXX}}$."
    ),
    "f56fbd44-a702-43b8-997e-7f1c79de6fa3": (
        "For $f(x)=-2x^2+6x-7$, the limit definition is "
        "$f'(x)=\\displaystyle \\lim_{h \\to 0} "
        "\\dfrac{\\boxed{\\phantom{XXXXXXXXXX}}}{h}$. Which expression belongs in the numerator?"
    ),
}


OPEN_RESPONSE_ACCEPTED = {
    "1f80a075-c070-453d-81fd-ca0bbb5baf3d": [
        "constant rate", "same at every point", "same for every x", "5 everywhere", "always 5",
    ],
}


EXPLANATION_OVERRIDES = {}


def collapse(value: str) -> str:
    value = html.unescape(value or "").replace("\u200b", "")
    value = re.sub(r"[ \t\r\f\v]+", " ", value)
    value = re.sub(r" *\n *", "\n", value)
    return value.strip()


def render_table(node: ET.Element) -> str:
    lines = []
    for row in node.findall("./Row") + node.findall("./row"):
        cells = []
        for cell in list(row):
            cells.append(render_node(cell).replace("\n", " ").strip())
        if cells:
            lines.append(" | ".join(cells))
    return "\n".join(lines)


def render_node(node: ET.Element | None) -> str:
    if node is None:
        return ""
    tag = node.tag.lower()
    if tag == "image":
        return ""
    if tag == "m":
        return f"${collapse(''.join(node.itertext()))}$"
    if tag == "me":
        return f"${collapse(''.join(node.itertext()))}$"
    if tag == "table":
        return render_table(node)

    parts = [node.text or ""]
    for child in node:
        parts.append(render_node(child))
        parts.append(child.tail or "")
        if child.tag.lower() in {"p", "list", "item", "row"}:
            parts.append("\n")
    return collapse("".join(parts))


def images_in(node: ET.Element | None) -> list[dict[str, str]]:
    if node is None:
        return []
    images = []
    for image in node.iter("image"):
        source = image.attrib.get("source", "").strip()
        if not source:
            continue
        description = image.find("description")
        alt = collapse("".join(description.itertext())) if description is not None else "Question figure"
        if not alt or re.fullmatch(r"image[- ]?\d*", alt, flags=re.I):
            alt = "Question figure"
        alt = re.sub(r"</?m>", "", alt)
        images.append({"src": source, "alt": alt})
    return images


def accepted_variants(expected: str) -> list[str]:
    expected = collapse(expected)
    variants = [expected]
    compact = re.sub(r"\s+", "", expected)
    if compact != expected:
        variants.append(compact)
    if expected.startswith("{") and expected.endswith("}"):
        variants.append(expected[1:-1])
    return list(dict.fromkeys(variant for variant in variants if variant))


def make_visual(title: str) -> dict[str, str]:
    return {"kind": "video-feedback", "title": f"{title} feedback"}


def build_question(source: dict, meta: dict, number: int) -> dict:
    root = ET.fromstring(source["content"])
    question_node = root.find("question")
    ksa_node = root.find("KSAs")
    primary_ksa = ksa_node.attrib.get("primary", "") if ksa_node is not None else ""
    visual = make_visual(meta["sectionTitle"])

    question = {
        "id": meta["id"],
        "uuid": meta["id"],
        "title": f"Learning-by-doing {meta['step']}",
        "sourceChapter": meta["chapter"],
        "section": meta["sectionTitle"],
        "learningStep": meta["step"],
        "difficulty": root.attrib.get("difficulty", "medium"),
        "topic": "Derivatives",
        "primaryKSA": primary_ksa,
        "ksaDescription": KSA_DESCRIPTIONS.get(primary_ksa, ""),
        "skill": meta["learning"],
        "question": render_node(question_node),
        "questionImages": images_in(question_node),
        "sequenceNumber": number,
    }

    if meta["id"] in NATIVE_CONTEXT_QUESTIONS:
        question["question"] = NATIVE_CONTEXT_QUESTIONS[meta["id"]]
        question["sourceContextRestored"] = True

    if meta["format"] == "mcq":
        override = MCQ_OVERRIDES.get(meta["id"])
        if override:
            question["question"] = override["question"]
            if root.tag != "MultipleChoice":
                question["sourceItemType"] = root.tag
                question["deliveryAdaptation"] = (
                    "Source-bank ShortAnswer adapted to multiple choice; source UUID, KSA, "
                    "stem construct, and correct answer retained."
                )
            if override.get("instructionalAdaptation"):
                question["instructionalAdaptation"] = override["instructionalAdaptation"]
            if override.get("feedbackRevision"):
                question["feedbackRevision"] = override["feedbackRevision"]
            question["correctIndex"] = override["correctIndex"]
            question["options"] = [
                {
                    **option,
                    "images": [],
                    "visualExplanation": visual,
                }
                for option in override["options"]
            ]
            return question

        choices = root.findall("./Choices/choice")
        correct_index = next(
            (index for index, choice in enumerate(choices) if choice.attrib.get("correct") == "true"),
            -1,
        )
        if correct_index < 0:
            raise ValueError(f"No correct option for {meta['id']}")
        question["correctIndex"] = correct_index
        question["options"] = []
        for choice in choices:
            label_node = choice.find("label")
            explanation_node = choice.find("explanation")
            question["options"].append({
                "label": render_node(label_node),
                "images": images_in(label_node),
                "explanation": render_node(explanation_node),
                "visualExplanation": visual,
            })
        return question

    expected_node = root.find("./Evaluation/Expression")
    expected = expected_node.attrib.get("expected", "") if expected_node is not None else ""
    model_node = root.find("ModelResponse")
    if model_node is None:
        model_node = root.find("CorrectExplanation")
    model = EXPLANATION_OVERRIDES.get(meta["id"], render_node(model_node))
    accepted = accepted_variants(expected) if expected else OPEN_RESPONSE_ACCEPTED.get(meta["id"], [])
    if not accepted:
        accepted = [model]

    prompt_addon = PROMPT_ADDONS.get(meta["id"])
    if prompt_addon:
        question["question"] = f"{question['question']}\n\n{prompt_addon}"
    question.update({
        "type": "free-response",
        "longResponse": True,
        "answer": {"value": expected or model, "accepted": accepted},
        "freeResponseOption": {
            "label": expected or model,
            "explanation": model,
            "visualExplanation": visual,
        },
    })
    return question


def main() -> None:
    source_items = json.loads(SOURCE.read_text())
    source_by_id = {item["PROBLEM_uuid"]: item for item in source_items}

    selection = []
    number = 0
    for section_index, section in enumerate(SECTIONS, start=1):
        for item_index, (item_id, item_format, learning) in enumerate(section["items"], start=1):
            number += 1
            selection.append({
                "id": item_id,
                "format": item_format,
                "learning": learning,
                "chapter": section["chapter"],
                "sectionTitle": section["title"],
                "step": f"{section_index}.{item_index}",
            })

    missing = [item["id"] for item in selection if item["id"] not in source_by_id]
    if missing:
        raise ValueError(f"Missing selected source items: {', '.join(missing)}")

    questions = [
        build_question(source_by_id[item["id"]], item, index)
        for index, item in enumerate(selection, start=1)
    ]
    OUTPUT.write_text(json.dumps(questions, ensure_ascii=False, indent=2) + "\n")
    print(f"Wrote {len(questions)} questions to {OUTPUT}")
    for question in questions:
        kind = "open" if question.get("type") == "free-response" else "mcq"
        print(
            f"{question['sequenceNumber']:02d} {kind:4} {question['primaryKSA']:8} "
            f"{question['id']} images={len(question['questionImages'])}"
        )


if __name__ == "__main__":
    main()
