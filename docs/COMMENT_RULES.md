# Comment Rules

The rule: **every function or method carries a header comment that answers three questions —
what it does, what goes in, what comes out.** A reader must be able to call the function
correctly without reading its body.

---

## 1. The required format

Every public/exported function, and any private helper whose signature is not self-evident,
gets a header comment with:

1. **What it does** — one or two sentences, imperative mood, including important side effects
   (writes a file, mutates an argument, calls a paid API, spawns a process).
2. **Inputs** — each parameter: name, expected type/shape, and meaning. Note defaults and
   what happens when a value is omitted or null.
3. **Output** — the return value's type/shape and meaning. If the function throws or raises
   on bad input, say when.

## 2. Python — `#` comment block before the `def`

Function documentation uses a `#` comment block placed **immediately before the `def` line**
(not a docstring inside the function). Shape: summary line(s), then `Args:` / `Returns:` /
`Raises:` as needed:

```python
# Synthesize narration audio for every step in parallel using the configured TTS provider.
# Args:
#   steps: list of {"scene": str, "text": str} narration steps, in play order.
#   provider: TTS provider id - "openai", "gemini", or "none" to skip synthesis.
#   voice: provider voice name, or None for the provider default.
# Returns:
#   dict mapping the step index (as a string) to a base64 WAV data URL; failed or
#   skipped steps are absent so the player falls back to browser TTS.
def build_audio_map(steps, provider, voice):
```

- The summary line states side effects: `# Write the assembled HTML player to `out` and
  return its path.`
- Mutations are outputs too — if a function mutates its argument (like the spec normalizers),
  the comment must say so: `# Normalize retry feedback prefixes in place; returns spec.`
- `Raises:` is required whenever the function raises on validation failure, since those
  messages reach users and models.
- Exception: **module-level** docstrings (the `"""…"""` at the top of a file describing the
  module's concern) stay as docstrings; only function/method documentation uses `#` blocks.

## 3. JavaScript / Node — JSDoc

Use a JSDoc block with `@param` and `@returns`:

```js
/**
 * Normalize an incoming variant descriptor into a stable, canonical shape.
 * Accepts friendly provider aliases ('claude'/'chatgpt'/'gpt') and clamps Best-of-N.
 *
 * @param {object} [variant] - Raw variant from the client. Missing fields get defaults.
 * @param {string} [variant.stage1Provider] - 'anthropic'|'claude'|'openai'|'chatgpt'.
 * @param {string} [variant.stage2Provider] - Same aliases as stage1Provider.
 * @param {string} [variant.pattern] - 'single' (default) or 'best-of-n'.
 * @param {number} [variant.stage1N] - Best-of-N count; clamped to 2–5, forced to 1 for single.
 * @returns {{stage1Provider: string, stage2Provider: string, pattern: string,
 *            stage1N: number, stage1Model: string, stage2Model: string}}
 *          Canonical variant used for both spawning and cache keys.
 */
export function normalizeMultiAgentVariant(variant = {}) {
```

- Async functions document the *resolved* value: `@returns {Promise<{html: string, cached:
  boolean}>}`.
- Functions that throw for callers to handle get `@throws {Error} When no problem id is
  present.`

## 4. React components

The header documents the props (the component's inputs) and what it renders:

```jsx
/**
 * One variant card in the multi-agent comparison grid: owns its own fetch state,
 * inline preview, and the Expand / Diagnosis modals.
 *
 * @param {object} props
 * @param {object} props.question - The problem being answered.
 * @param {number} props.selectedIndex - The student's chosen option index.
 * @param {string} props.studentResponse - Free-response text, if any.
 * @param {object} props.variant - Multi-agent variant descriptor (providers + pattern).
 * @param {boolean} props.armed - Whether the card should fetch; false renders the Run button.
 * @param {() => void} props.onArm - Called when the user arms the card.
 */
export default function ComparisonCard({ question, selectedIndex, ... }) {
```

## 5. Proportionality

Match the comment's weight to the function's reach:

| Function kind | Requirement |
|---|---|
| Exported / public API (barrel exports, `core/` functions used across modules) | Full format: purpose + every input + output |
| Private helper with non-obvious signature (dict shapes, index conventions) | Full format |
| Private one-liner whose name and params say everything (`optionLetter(index)`) | Single-line purpose comment or none |
| HTTP handlers | Purpose + the request fields consumed + response shape |

Do not pad trivial helpers with boilerplate blocks — an empty `@param {number} index - the
index` line that repeats the name adds noise, not information. If a parameter needs no
explanation beyond its name, describe only the ones that do, but always state the output.

## 6. Inline comments (inside function bodies)

Header comments describe the interface; inline `//` / `#` comments are reserved for
constraints the code cannot express:

- why the code is shaped unusually (an external validator, API quirk, or player contract);
- shared mutable state and who touches it;
- deliberate degraded paths ("last resort" fallbacks) so nobody "fixes" them.

Never narrate the next line, never leave changelog notes ("fixed…", "changed from…"), and
never keep dead code in comments — git remembers.

## 7. Keeping comments true

A wrong comment is worse than none. Whenever a signature, return shape, or side effect
changes, updating the header comment is part of the change — a PR that changes behavior but
not the comment above it is incomplete.
