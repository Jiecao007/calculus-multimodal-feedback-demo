# Calculus Multimodal Feedback Demo

A Learnvia-style calculus demo that embeds the original colleague Python video
feedback generator inside a React/Node learning interface.

After a student submits an answer, the frontend calls the Node endpoint
`/api/video-feedback`. That endpoint invokes:

```text
feedback_generator/generate_feedback.py
```

The generated standalone feedback HTML is embedded back into the platform with
an iframe. The long pedagogical prompt, spec authoring rules, template assembly,
and reveal-gated feedback player come from the original Python generator.

## Run Locally

Install Node dependencies:

```bash
npm install
```

Install Python dependencies for the original feedback generator:

```bash
python -m pip install -r feedback_generator/requirements.txt
```

Create `.env` from the example:

```bash
cp .env.example .env
```

Add the OpenAI key required by the original generator:

```text
OPENAI_API_KEY=your-openai-api-key
OPENAI_MODEL=gpt-4o-mini
FEEDBACK_LLM_MODEL=gpt-5.5
FEEDBACK_TTS_PROVIDER=openai
```

Run both frontend and backend:

```bash
npm run dev:all
```

Open:

```text
http://127.0.0.1:5173/
```

## Current Question Set

The active demo question set is defined in:

```text
src/data/demoQuestionSet.js
```

It currently contains four Learnvia-style calculus questions about derivative
limits and indeterminate forms.

## Important Files

- `feedback_generator/generate_feedback.py`: original Python generator
- `feedback_generator/feedback_template.html`: original generated-player template
- `api/video-feedback.js`: Node bridge that invokes the Python generator
- `src/components/VideoFeedbackPlayer.jsx`: iframe embed for generated feedback HTML

## Notes

- GLM is not used for video feedback generation.
- The Python generator requires `OPENAI_API_KEY`.
- `FEEDBACK_TTS_PROVIDER=openai` generates a warmer embedded tutor voice. Set it to `none`
  only when you intentionally want the faster, more mechanical browser-TTS fallback.
- New feedback uses the four-part flow: visual diagnosis, worked example, focused application,
  and response-specific feedback before Reveal. Correct responses get congratulations plus one
  visually supported worked example.
- Do not commit `.env` or API keys.

## Deploy a Public Demo on Render

This repository includes a `Dockerfile` and `render.yaml` for a single Render Web
Service. The container builds the Vite frontend, serves it from Express, exposes
the `/api/*` routes, and installs the Python feedback generator.

1. Push the repository to GitHub.
2. In Render, create a new Blueprint and select this repository.
3. When prompted, set `OPENAI_API_KEY` as a secret environment variable.
4. Deploy and open the generated `onrender.com` URL.

The tracked `feedback_cache_seed/` directory contains legacy curated examples; the current
design version deliberately ignores older entries so the removed transfer layout cannot leak
into new sessions. New runtime cache entries are written to `FEEDBACK_CACHE_DIR`. The default Render
configuration uses ephemeral storage; attach a persistent disk and point
`FEEDBACK_CACHE_DIR` at its mount path if generated cache must survive redeploys.
