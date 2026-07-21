# GPT-5.5 Interactive Feedback Generator

This tool turns a question, reference answer, knowledge points, and a student's response
into a standalone interactive feedback player. The examples informed the instructional
design, but they are not runtime dependencies.

The generated HTML is designed to be embedded below a question in a learning platform.
It contains only the feedback experience:

- an animated or interactive visual;
- synchronized narration and captions;
- playback and answer-reveal controls;
- optional, necessity-based key-concept explanations;
- optional transfer practice after the answer is revealed.

It deliberately does **not** repeat the question stem, MCQ options, correctness banner,
or the student's response card. Those elements remain the responsibility of the host
learning platform.

## Run the browser app

1. Put the key in `.env`:

   ```text
   OPENAI_API_KEY=your_key_here
   ```

2. Install the current OpenAI Python SDK if needed:

   ```bash
   python3 -m pip install "openai>=2.38.0"
   ```

3. Start the app:

   ```bash
   python3 feedback_generator/feedback_app.py
   ```

4. Open <http://127.0.0.1:8765>. Generated pages are saved under
   `generated_feedback/`.

Do not open `feedback_generator_ui.html` directly with a `file://` URL. The browser UI
calls the local Python server, so opening the file without starting `feedback_app.py`
causes a `Failed to fetch` error.

The default is `gpt-5.5` through the Responses API with strict Structured Outputs.
Browser TTS is the default. OpenAI Studio TTS remains available as an optional checkbox.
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
and optional transfer practice together. This keeps the visual implementation aligned with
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

The player follows four core parts, followed by an optional fifth transfer part:

1. diagnose the first decisive mismatch without overinterpreting the response;
2. teach and test the condition, distinction, or missing step that bridges the response to
   the target reasoning;
3. ask the learner to apply that same bridge in a revised-response text box; Reveal remains
   locked until a non-empty response is submitted;
4. answer that retry question and reveal the shortest justified correction, with optional
   visual explanation;
5. optionally present a near-isomorphic transfer question after Reveal.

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

Add `--transfer-practice` to include one gated, near-isomorphic practice question.
Use `--tts none` for the fastest generation and browser speech fallback. When Studio TTS
is enabled, narration clips are generated concurrently and embedded in the final HTML.
