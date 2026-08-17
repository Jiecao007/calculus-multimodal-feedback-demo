# Calculus Multimodal Feedback Demo

A Learnvia-style calculus demo that embeds the original colleague Python video
feedback generator inside a React/Node learning interface.

After a student submits an answer, the frontend calls the Node endpoint
`/api/video-feedback`. That endpoint invokes:

```text
backend/feedback_generator/generate_feedback.py
```

The generated standalone feedback HTML is embedded back into the platform with
an iframe. The long pedagogical prompt, spec authoring rules, template assembly,
and reveal-gated feedback player come from the original Python generator.

For open responses, the endpoint now uses a hybrid adaptive pipeline:

1. A fast diagnostic call selects a misconception route and authors only a compact,
   response-specific Section 1 grounded in the student's exact words.
2. Sections 2-4, their interaction, and their studio audio are reused from a pre-generated
   route pack whenever one is configured.
3. The server composes the adaptive Section 1 with that route pack and saves the complete
   final HTML under a cache key derived from the question, normalized student response, and
   feedback design version. Repeating the same response returns the saved final feedback.

If a question has no matching pre-generated route pack, the existing full generator is used as
a fallback, and that result is still composed and cached. Because Section 1 narration changes at
runtime, it uses the player's browser-TTS fallback; pre-generated later sections retain their
embedded OpenAI audio.

Coding conventions live in [docs/CODE_GUIDELINES.md](docs/CODE_GUIDELINES.md); comment rules
(every method documents its purpose, inputs, and output) live in
[docs/COMMENT_RULES.md](docs/COMMENT_RULES.md).

## Project Structure

The repo is split into two npm workspaces plus shared tooling at the root:

- `backend/` — Express server (`server.js`), API routes (`api/`), the Python feedback
  generator (`feedback_generator/`), and the committed seed cache (`feedback_cache_seed/`).
- `frontend/` — the React/Vite app (`src/`, `index.html`, `vite.config.js`, `public/`).
- `test/`, `scripts/`, `.env` — shared, stay at the repo root.

Root commands (`npm run dev:all`, `npm run build`, `npm test`) work as before. The backend can
also run standalone with `cd backend && npm run dev`. The Vercel deploy path (`vercel.json` and
the serverless wrappers in `backend/api/`) is retired; Render/Docker is the supported deploy.

## Run Locally

Install Node dependencies:

```bash
npm install
```

Install Python dependencies for the original feedback generator:

```bash
python -m pip install -r backend/feedback_generator/requirements.txt
```

Create `.env` from the example:

```bash
cp .env.example .env
```

Add the OpenAI key required by the original generator:

```text
OPENAI_API_KEY=your-openai-api-key
OPENAI_MODEL=gpt-4o-mini
FEEDBACK_LLM_PROVIDER=openai
FEEDBACK_LLM_MODEL=gpt-5.5
FEEDBACK_TTS_PROVIDER=openai
RETRY_FEEDBACK_PROVIDER=openai
RETRY_FEEDBACK_MODEL=gpt-5.5
RETRY_FEEDBACK_TIMEOUT_MS=20000
CORRECT_FEEDBACK_MODEL=gpt-5.5
OPEN_RESPONSE_CLASSIFIER_MODEL=gpt-5.5
OPEN_RESPONSE_CLASSIFIER_TIMEOUT_MS=20000
```

To use the Claude five-section feedback flow for incorrect responses, set:

```text
CLAUDE_API_KEY=your-anthropic-api-key
FEEDBACK_LLM_PROVIDER=anthropic
FEEDBACK_LLM_MODEL=claude-opus-5
RETRY_FEEDBACK_PROVIDER=anthropic
RETRY_FEEDBACK_MODEL=claude-opus-5
```

`FEEDBACK_LLM_PROVIDER` may be omitted when the model name starts with `claude-`.
Each Section 2/4 submission calls `RETRY_FEEDBACK_MODEL` in real time; no canned verdict is shown
when that model call is unavailable.
Correct-response reinforcement continues to use `CORRECT_FEEDBACK_MODEL` through OpenAI.

Run both frontend and backend:

```bash
npm run dev:all
```

On entry, the app asks which learning path to use:

- Version 1: Detect → Learn → Correct → Reveal.
- Version 2: Detect → Correct; a correct first retry ends the feedback, while an incorrect retry
  continues to Learn → Re-correct → Reveal.
- Compare · Multi-agent: an eight-variant comparison grid (see below).

## Multi-agent comparison

The "Compare · Multi-agent" path implements the staged pipeline in `Multi-agent.md` and renders
every combination side by side after a submission:

- **Stage 0 — Front door:** the existing cache short-circuit and misconception routing.
- **Stage 1 — Diagnosis:** one strong `CORE_BLUEPRINT` blueprint, produced either as a **single
  strong call** or as **Best-of-N + Judge** (N parallel diagnoses, one judge picks the best).
- **Stage 2 — Section production:** a **true four-agent parallel fan-out** (Mistake, Rule +
  Example, Apply, Reveal) plus one visual worker; the answer is embargoed to the Reveal agent.
- **Stage 4 — Assembly:** the existing deterministic template merge (no LLM).

Every variant renders the **Version 1** learning arc (Detect → Learn → Correct → Reveal); only
the models and the Stage 1 pattern change. Each of Stage 1 and Stage 2 runs independently on
**Claude** (`claude-opus-5`) or **ChatGPT** (`gpt-5.5`), so the grid shows
`{single, Best-of-N} × {Stage 1: Claude, ChatGPT} × {Stage 2: Claude, ChatGPT}` = 8 cards, two
per row. Each card generates on demand (or use "Generate all 8"), keeps an inline preview, and
offers:

- **Expand** — the full-screen player for that variant.
- **Diagnosis** — the Stage 1 `CORE_BLUEPRINT` (how the diagnosis read the response, the decisive
  error, the teaching bridge, the planned sections/visual, and — for Best-of-N — the judge's pick).
- **Stage 1 / Stage 2 / Audio / Total timing** — generation time per stage (the Python generator
  writes a timing sidecar that the Node bridge attaches to the feedback payload as `multiAgentMeta`).

The multi-agent comparison **always generates fresh** — it never reads from or writes to the
feedback cache — because it is a live A/B of provider/pattern choices and a cached result would
freeze the timings. Every card render (and "Generate all 8") is therefore new work counted
against the feedback rate limit.

Generating the variants live needs **both** `OPENAI_API_KEY` and `CLAUDE_API_KEY` in `.env`
(see `.env.example`). The Node bridge passes per-stage flags to the Python generator:
`--feedback-version multi-agent --stage1-llm … --stage2-llm … --stage1-pattern single|best-of-n`.

New results are saved as both `.json` and directly openable `.html` files under
`feedback_review_cache/<version>/`. The first valid worked-example core for each question is stored
under that version's `worked-examples/` folder and reused across wrong options. Its setup and
solution steps stay fixed, while narration and spotlight emphasis remain response-specific.

To regenerate all four feedback variants for the first multiple-choice question without reading
either the runtime or seed cache, start the app with a question-scoped cache bypass:

```bash
FEEDBACK_BYPASS_CACHE_QUESTION_IDS=limit-definition-derivative-q1-representation npm run dev:all
```

Newly generated feedback is still written to the runtime cache. Restart without the variable to
use those new cache entries normally. Multiple question IDs can be separated with commas.

Open:

```text
http://127.0.0.1:5173/
```

## Current Question Set

The active demo question set is defined in:

```text
frontend/src/data/learningByDoingQuestions.json
```

It contains the selected 25-item derivative learning-by-doing sequence: five
KSA3.2 foundation items, thirteen KSA3.3.1 items, and seven KSA3.3.2 items.
The source-bank answers and explanations are retained as canonical generation
context. Student-facing feedback is generated after submission by the configured
OpenAI models through `/api/video-feedback`; the source explanation is not used
as a prewritten replacement for generated feedback.

## Important Files

- `backend/feedback_generator/generate_feedback.py`: original Python generator
- `backend/feedback_generator/classify_open_response.py`: real-time route selection and Section 1 diagnosis
- `backend/feedback_generator/feedback_template.html`: original generated-player template
- `backend/api/video-feedback.js`: Node bridge that invokes the Python generator
- `backend/api/open-response-categories.js`: misconception routes and local diagnostic fallback
- `frontend/src/components/VideoFeedbackPlayer.jsx`: iframe embed for generated feedback HTML

## Notes

- GLM is not used for video feedback generation.
- The Python generator requires `OPENAI_API_KEY`.
- `FEEDBACK_TTS_PROVIDER=openai` generates a warmer embedded tutor voice. Set it to `none`
  only when you intentionally want the faster, more mechanical browser-TTS fallback.
- Incorrect-response feedback uses a four-part flow: direct visual diagnosis; a general rule
  followed by a changed-surface worked example; focused application with fast explicit feedback;
  and a gated Reveal. Timed `Look here` cues synchronize narration with visual attention.
- Correct responses get one reinforcement section: congratulations plus a visual or structural
  explanation of the course-relevant concept, using the same left-demo/right-audio player layout.
  Captions stay hidden until the learner enables them.
- Do not commit `.env` or API keys.

## Deploy a Public Demo on Render

This repository includes a `Dockerfile` and `render.yaml` for a single Render Web
Service. The container builds the Vite frontend, serves it from Express, exposes
the `/api/*` routes, and installs the Python feedback generator.

1. Push the repository to GitHub.
2. In Render, create a new Blueprint and select this repository.
3. When prompted, set `OPENAI_API_KEY` as a secret environment variable.
4. Deploy and open the generated `onrender.com` URL.

The tracked `feedback_cache_seed/` directory contains deployable pre-generated feedback. On a
cache miss, the server checks this directory after the runtime cache, so demo responses can load
immediately after each deployment. Design-version-3 entries remain valid as reusable route packs;
composed response-specific feedback is stored as design version 5. New runtime cache entries are
written to `FEEDBACK_CACHE_DIR`. The default Render configuration uses ephemeral storage;
periodically promote curated route packs into `feedback_cache_seed/`, or attach a persistent disk
and point `FEEDBACK_CACHE_DIR` at its mount path if generated final feedback must survive redeploys.
