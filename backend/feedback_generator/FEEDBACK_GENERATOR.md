# Interactive Feedback Generator

This tool turns a question, reference answer, knowledge points, and a student's response
into a standalone interactive feedback player. The examples informed the instructional
design, but they are not runtime dependencies.

The generated HTML is designed to be embedded below a question in a learning platform.
It contains only the feedback experience:

- an animated or interactive visual;
- synchronized natural narration with captions hidden by default;
- playback and answer-reveal controls;
- gaze-guiding spotlight cues; and
- a response-specific Section 3 check before Reveal.

The existing OpenAI player deliberately does **not** repeat the question stem, MCQ options,
correctness banner, or the student's response card. Those elements remain the responsibility
of the host learning platform. The Claude player is the exception: Section 1 includes an exact,
uncropped response card so the error under exploration is always visible.

## Claude five-section flow

The Anthropic path uses the independent prompt in `claude_system_prompt.txt` and the
independent player in `claude_feedback_template.html`. Run it with:

```bash
python3 feedback_generator/generate_feedback.py \
  --llm anthropic \
  --llm-model claude-opus-5 \
  --tts none \
  ...
```

Its incorrect-response flow is: interactive exploration of the exact student error, first
retry, symbolic general rule plus a worked example, conditional second retry, and concise
answer reveal. A correct first retry skips Sections 4 and 5 after the learner sees Section 3.
OpenAI Version 1 retains its existing four-scene contract and player. When a valid Version 1
cache exists, OpenAI Version 2 reuses its four scenes and narration clips verbatim, then uses
`openai_immediate_correction_prompt.txt` only to author and insert one correction checkpoint.
Only a missing Version 1 prerequisite triggers full four-section authoring. Its player is
`openai_five_section_template.html`, which is derived from the Version 1 player; it does not read
the Claude prompt or Claude template.

To pre-generate Version 2 for every MCQ among the first ten learning-by-doing positions, run:

```bash
npm run prewarm:version2:first10
```

Claude authors and the app assembles the complete five-section HTML before any learner retry
exists. Section 2 and Section 4 feedback are deliberately not pre-generated: after the page is
open, each `Check response` submission calls the selected provider for one brief comment based
on that exact response. Pedagogical wording audits are warnings used for prompt tuning; they do
not rewrite the authored sections or discard the otherwise runnable generation. Set
`CLAUDE_STRICT_VALIDATION=1` only when intentionally evaluating prompt compliance.

Claude scenes reuse the OpenAI player's stage, controls, spacing, hidden-caption behavior, and
amber voice-synchronized spotlight. Scene HTML is limited to compact shared math cards; verbose
inline-styled layouts are rejected before TTS or assembly.

## Run the browser app

1. Put one or both authoring keys in `.env`:

   ```text
   OPENAI_API_KEY=your_key_here
   CLAUDE_API_KEY=your_anthropic_key_here
   ```

2. Install the current OpenAI Python SDK if needed:

   ```bash
   python3 -m pip install "openai>=2.38.0"
   ```

3. Start the app:

   ```bash
   python3 feedback_generator/feedback_app.py
   ```

4. Open <http://127.0.0.1:8765>, then choose **GPT** or **Claude** in the Model menu.
   GPT uses the OpenAI authoring prompt; Claude uses the independent
   `claude_system_prompt.txt`. Generated pages are saved under
   `generated_feedback/`.

Do not open `feedback_generator_ui.html` directly with a `file://` URL. The browser UI
calls the local Python server, so opening the file without starting `feedback_app.py`
causes a `Failed to fetch` error.

The default is `gpt-5.5` through the Responses API with strict Structured Outputs.
Embedded OpenAI tutor speech is the default. Browser TTS remains a fallback.
The app accepts both standard `OPENAI_API_KEY` / `OPENAI_BASE_URL` variables and the
existing compatible-endpoint names `api_key` / `api_base`.
When `OPENAI_API_KEY` is present, it takes precedence as a credential pair: without an
`OPENAI_BASE_URL`, requests go directly to `https://api.openai.com/v1` and the legacy
`api_base` is ignored. This prevents an official key from being sent to an older proxy.

Speech credentials can be configured independently from feedback authoring. With the current
compatible endpoint, the generator uses the supported `tts-1` model with the `nova` voice.
For the more natural current OpenAI speech model, add a dedicated official key locally:

```text
OPENAI_TTS_API_KEY=your_official_openai_key
```

When this key is present and `OPENAI_TTS_BASE_URL` is omitted, speech goes directly to the
official OpenAI endpoint and defaults to `gpt-4o-mini-tts` with the `marin` voice. Optional
overrides are `OPENAI_TTS_MODEL` and `OPENAI_TTS_VOICE`. Never paste API keys into generated
feedback HTML; keep them in `.env`.

Generation defaults to the original coherent authoring path: one `high`-reasoning call reads
the complete source and produces the pedagogy, four scenes, narration, interactive visual,
worked example, and Section 3 answer-checking data together. This keeps the visual implementation aligned with
the teaching explanation. Narration clips are then synthesized concurrently and embedded in
the standalone page.

## Inputs

The browser app accepts text, images, or both for the question, reference answer, and
student response. For MCQs, the options are entered or uploaded as one complete option
set rather than as four separate uploads.

Two optional curriculum fields keep the feedback within the learner's instructional
boundary:

- `current_unit`: the unit currently being taught;
- `teaching_trajectory`: the ordered course content leading to and following that unit.

Knowledge points are optional. The generator may create up to three clickable key-concept
hooks when a central term, notation, or procedure needs explanation beyond the main narration.
It prefers one strong hook; an empty concept list is valid after that necessity check.

## Output behavior

The player follows four core parts:

1. visually diagnose the exact response and show what it represents;
2. teach the target knowledge through one fully solved, changed-surface worked example, using
   a visual only when it improves understanding;
3. ask one focused application question and give brief correct, partial, or incorrect feedback;
4. unlock Reveal after that feedback, then show the answer with one necessary reason.

For a correct initial response, the compact path is: brief congratulations followed by one
visually supported worked example. It contains no diagnosis, answer box, or transfer question.

Every page includes one interactive teaching visual. It may diagnose a consequence before
Reveal, or it may appear in the gated final scene when the correct mechanism is what needs a
visual explanation. A valid mathematical idea is not marked as wrong merely because the
student used it at the wrong stage; only the invalid use or conclusion is marked in red.
Dynamic values are kept in bounded readouts, and custom widgets are required to audit label
placement at all slider and narration states.

The visual is task-centered rather than gap-centered: its dominant base must preserve the
question's actual function, diagram, region, expression, data, givens, and requested
relationship. The student's error is added as the smallest faithful overlay. Derivative,
instantaneous-rate, secant-slope, and difference-quotient items illustrate when a custom
widget is usually needed to show an exact function, linked points, and a constructed secant.
For any faithfully visualizable error, Section 1 must locate the response's mathematical meaning
inside the representation native to that item. Depending on the problem, this may be a position,
interval, region, curve, geometric construction, table/chart selection, event subset, mapping, or
process state. A red formula or numeric readout alone is not a visualization. Symbolic expressions
such as `x+a` and `f(x)+f(a)` are examples of this rule, not special-case templates.
This is not a topic-based hard rule: the engine is selected from the marks, relationships,
and authentic interaction the specific task requires. The generic graph is used only when
one real function versus one explicitly claimed constant reference is sufficient.

The correct answer is gated until the learner selects Reveal. Pre-reveal scenes may use
evidence already present in the question, but may not expose the correct option, final
formula, or result.

## Command-line use

```bash
python3 feedback_generator/generate_feedback.py \
  --question "..." \
  --answer "..." \
  --knowledge-points "concept one" "concept two" \
  --response "..." \
  --type open \
  --tts none \
  --out feedback_out.html
```

Use `--tts none` for the fastest generation and browser speech fallback. When Studio TTS
is enabled, narration clips are generated concurrently and embedded in the final HTML.
