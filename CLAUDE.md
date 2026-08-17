# CLAUDE.md

Guidance for Claude Code when working in this repository. The full conventions live in
[docs/CODE_GUIDELINES.md](docs/CODE_GUIDELINES.md) and
[docs/COMMENT_RULES.md](docs/COMMENT_RULES.md) — read them before any non-trivial change.

## What this project is

A calculus feedback demo: a React/Vite frontend, an Express backend, and a Python generator
that authors interactive "video" feedback pages with LLMs (OpenAI + Anthropic), including a
multi-agent comparison grid (Stage 1 diagnosis → Stage 2 four-agent fan-out).

## Layout (npm workspaces)

- `backend/` — `server.js`, `api/` routes (`api/video-feedback/` submodules behind the
  `api/video-feedback.js` barrel), the Python generator `feedback_generator/`
  (`core/` modules behind the `generate_feedback.py` CLI entry), seed cache.
- `frontend/` — React app; `src/styles/index.css` is an ordered `@import` manifest.
- `test/`, `scripts/`, `.env` — shared, at the repo root. `.env` holds the API keys.

## Commands (run from the repo root)

- `npm run dev:all` — API (:3002) + Vite (:5173) together. `npm run dev` / `npm run server`
  for one side. `cd backend && npm run dev` works standalone.
- `npm test` — `node --test`, must stay 28/28. `npm run build` — frontend build.

## Key code rules (digest — full rules in docs/CODE_GUIDELINES.md)

1. **Match surrounding style.** JS: ESM, 2-space, single quotes. Python: snake_case,
   `_private` helpers, lazy SDK imports. No file grows past ~500 lines.
2. **Dependency direction is one-way.** Python: entry → authoring/assembly/tts/validation →
   `core/llm` → schemas/prompts/config. Node: handlers → generate → cache/python/problem/
   variants → config. Never import upward.
3. **Public surfaces are contracts.** External code imports the `video-feedback.js` barrel;
   the `generate_feedback.py` CLI flags pair with `video-feedback/generate.js`; change both
   sides together. Never rename/remove existing exports.
4. **Anything that changes generated output must appear in the cache key** (and bumps the
   design version). See `video-feedback/variants.js`.
5. **LLM output is untrusted.** Follow the defense ladder: schema-validate → deterministic
   repair → one retry with the violation quoted back → fail with a message naming the rule.
6. **Tests never call paid APIs.** Stub keys/fetch, use temp cache dirs.
7. **Pure moves never mix with behavior changes**; use `git mv`.

## Comment rules (digest — full rules in docs/COMMENT_RULES.md)

Every function/method carries a header answering: **what it does, what the inputs are, what
the output is.** Python → a Google-style **docstring** (summary, optional detail, then
`Args:` / `Returns:` / `Raises:`); executable scripts keep their `#!/usr/bin/env python3`
shebang and a module docstring. JavaScript → JSDoc `@param` / `@returns`
(`@returns {Promise<...>}` for async). React components → JSDoc documenting each prop. State
side effects (file writes, paid API calls, in-place mutation, subprocesses). Headers cover
the *what*/*why*; inline comments cover the *how* — only genuinely non-obvious logic. Trivial
self-evident helpers: no header. No narration, no changelog talk, no dead code. Updating the
header is part of any signature/behavior change.

## Cautions

- `.env` contains real API keys — never commit, print, or copy them elsewhere.
- Multi-agent generation always bypasses the cache; every card run costs real API money.
- `feedback_cache_seed/` is committed pre-generated content; changing cache-key composition
  or design versions silently invalidates it — call that out explicitly when you do it.
- The Vercel deploy path (`vercel.json`, thin `api/` wrappers) is retired; Render/Docker
  (`Dockerfile`, `render.yaml`) is the supported deploy.
