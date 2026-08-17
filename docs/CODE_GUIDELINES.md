# Code Guidelines

Rules for writing and changing code in this repository. They describe the conventions the
codebase already follows — when in doubt, match the surrounding code.

---

## 1. Repository layout rules

The repo is split into two npm workspaces plus shared tooling:

| Location | What belongs there | What must NOT go there |
|---|---|---|
| `backend/` | Express server, `api/` routes, the Python generator (`feedback_generator/`), committed seed cache | React code, browser-only assets |
| `frontend/` | React app, Vite config, styles, static assets | Node server code, secrets, API keys |
| `test/` | Cross-cutting `node --test` files | Anything imported by production code |
| `scripts/` | One-off build/prewarm tooling | Code the app depends on at runtime |
| repo root | `.env`, workspace manifest, Dockerfile, docs | Application source files |

- **Path coupling is a contract.** `backend/api/` resolves `projectRoot` relative to itself and
  expects `feedback_generator/` and `feedback_cache_seed/` as siblings. The Python code anchors
  templates beside `generate_feedback.py` and reads `.env` from the repo root. If you move a
  file, search for `__dirname`, `__file__`, and `path.resolve` usages that assume its old home.
- **Secrets live only in `.env`** (never committed). Every new env var gets a documented entry
  in `.env.example` with its default.

## 2. Module-size and structure rules

- **No monolith files.** `generate_feedback.py` and `video-feedback.js` were deliberately split;
  do not grow any file back past ~500 lines. New functionality goes in the module that owns its
  concern, or a new module.
- **Dependency direction is one-way.** Python: `generate_feedback.py` (orchestrator) →
  `core/authoring_* / assembly / tts / validation / worked_example` → `core/llm` →
  `core/schemas / prompts / config`. Node: `handlers → generate → cache / python / problem /
  variants → config`. Never import "upward" — if you need something from a higher layer,
  the call belongs in the orchestrator, not the lower module.
- **Barrels preserve public surfaces.** External consumers import `backend/api/video-feedback.js`
  (the barrel), never the submodules directly. New exports are added to the barrel; existing
  export names are never renamed or removed.
- **Shared mutable state lives in exactly one module** and is documented as such (e.g. the
  in-flight dedup `Map` in `video-feedback/cache.js`, the token-accounting lock in
  `core/llm.py`). Never duplicate such state into a second module.

## 3. JavaScript / Node rules (backend)

- ES modules only (`"type": "module"`); `import`/`export`, never `require`.
- 2-space indent, single quotes, semicolons, trailing commas in multiline literals.
- `camelCase` for functions/variables, `SCREAMING_SNAKE_CASE` for module constants,
  `PascalCase` only for classes/components.
- Async style: `async/await` with `try/finally` for cleanup (temp files are always removed in
  `finally`, best-effort with `.catch(() => {})`).
- Errors thrown to the user must be actionable sentences ("Multi-agent feedback needs an API
  key for each stage provider: …"), not codes or fragments.
- **Anything that changes generated output must appear in the cache key.** If you add a knob
  (model, pattern, flag) that alters what the Python generator produces, add it to the relevant
  `*CacheKey` function and bump the design version constant.
- Subprocess boundaries: Node ↔ Python communicate only via CLI args, env vars, and temp-file
  sidecars — never by parsing free-form stdout.

## 4. React / frontend rules

- Function components with hooks; no class components.
- One component per file in `src/components/`, named `PascalCase.jsx` matching its export.
- Fetch logic lives in `src/api/*` modules, not inside components.
- Effect dependencies must be stable: derive keys with `useMemo` (see `variantKey` in
  `ComparisonCard.jsx`) rather than putting fresh objects/strings in dependency arrays —
  an unstable dependency re-fires fetches and costs real API money.
- Backend calls go to relative `/api/...` paths (the Vite proxy / same-origin model);
  never hardcode a host or port in component code.
- Expensive generation must be user-initiated (mount-on-demand, explicit Run buttons) —
  never fire a fleet of LLM requests on mount.

## 5. Python rules (`backend/feedback_generator/`)

- `snake_case` functions; `_leading_underscore` for module-private helpers;
  `SCREAMING_SNAKE_CASE` constants; 4-space indent.
- Third-party SDKs (`openai`, `anthropic`) are imported lazily inside the functions that use
  them — module import must never require network credentials or heavy deps.
- **Every LLM output is untrusted input.** New model-facing code follows the established
  defense ladder: schema-validate → mechanically repair what can be repaired deterministically
  (prefix normalization, JSON re-parse, flattened-tool-input repair) → retry once with the
  violation quoted back → only then fail with a message naming the unmet rule.
- Validators raise `ValueError` with a sentence that states the exact rule violated — those
  strings are shown to users and fed back to models, so keep them precise.
- Progress goes to `stderr` in the established bracketed style (`[multiagent] …`,
  `[background] …`); `stdout` stays clean (the Node bridge treats non-zero exit + stderr as
  the error message).
- The CLI surface of `generate_feedback.py` (flags, defaults, choices) is a compatibility
  contract with `backend/api/video-feedback/generate.js` — change both sides together.

## 6. CSS rules

- `frontend/src/styles/index.css` is an **ordered `@import` manifest** — the import order is
  the cascade order and must not be reordered.
- New styles go in the partial that owns the component area (`compare-grid.css`,
  `chat.css`, …); create a new partial only for a genuinely new page area, and append its
  `@import` at the position matching where its rules previously would have lived.
- Use the design tokens in `tokens.css` (`var(--color-…)`, `var(--radius)`) — no new raw hex
  colors when a token exists. Class naming follows the existing BEM-ish pattern
  (`.feedback-compare__card`, `.ma-btn--run`).

## 7. Testing rules

- Tests run with the built-in runner: `npm test` (`node --test`), from the repo root.
- Tests never call paid APIs: delete/stub keys (`delete process.env.OPENAI_API_KEY`), stub
  `globalThis.fetch`, and use temp cache dirs (`fs.mkdtemp`) cleaned up in `after()`.
- When behavior is guaranteed by generated artifacts (templates, prompts), source-contract
  tests may assert on file contents — but they must read the *current* file layout (e.g. the
  entry + `core/` concatenation), not assume a single file.
- A change to caching, variants, or the Python CLI flags needs a test alongside it — those are
  the places silent breakage costs the most.

---

## 8. Comment rules

Comment rules live in their own document: **[COMMENT_RULES.md](COMMENT_RULES.md)**.

The core rule: every function or method carries a header answering three questions —
**what it does, what its inputs are, what its output is** (Python: a Google-style docstring
with `Args:`/`Returns:`/`Raises:`; JavaScript: JSDoc with `@param`/`@returns`; React
components document their props). Headers cover the *what* and *why*; inline comments are
reserved for the *how* — the non-obvious logic the code cannot express on its own.

---

## 9. Change discipline

- One concern per commit; refactors (pure moves) never mix with behavior changes.
- Use `git mv` for moves so history follows the file.
- Before merging: `npm test` green, `npm run build` clean, and — if the Python generator was
  touched — one live generation through the UI (`npm run dev:all`).
- Anything hard to reverse (deleting caches, changing cache-key composition, bumping design
  versions) gets called out explicitly in the commit message, since it invalidates
  pre-generated content.
