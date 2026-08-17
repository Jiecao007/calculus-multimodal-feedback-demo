/**
 * Thin wrapper around the /api endpoints, with safe error fallbacks so the
 * UI keeps working even when the backend / OpenAI key is missing.
 */
const API_BASE = import.meta.env.VITE_API_BASE || '';

/**
 * POST a JSON body to an API path and parse the JSON response.
 *
 * @param {string} path - Endpoint path (e.g. '/api/chat'), appended to API_BASE.
 * @param {object} body - Request payload; serialized with JSON.stringify.
 * @returns {Promise<object>} The parsed JSON response body.
 * @throws {Error} On any non-2xx status — uses the server's `error` message when the
 *   error body is JSON, otherwise `Request failed (<status>)`.
 */
async function postJSON(path, body) {
  const res = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const errBody = await res.json();
      if (errBody.error) message = errBody.error;
    } catch { /* ignore */ }
    throw new Error(message);
  }
  return res.json();
}

/**
 * Ask the Socratic tutor for its next chat reply.
 *
 * @param {object} args
 * @param {Array<{role: string, content: string}>} args.messages - Chat history, oldest
 *   first (roles 'user'/'assistant'); the server keeps only the last 20 messages.
 * @param {object} args.problem - The current question (topic, skill, question, options…).
 * @param {?object} args.submission - Post-submit context ({submitted, isCorrect,
 *   selectedIndex, hintsUsed, earnedScore}), or null before the student submits.
 * @returns {Promise<{content: string}>} The tutor's reply text.
 * @throws {Error} When the request fails (see postJSON).
 */
export async function sendChat({ messages, problem, submission }) {
  return postJSON('/api/chat', { messages, problem, submission });
}

/**
 * Fetch one progressive hint for a problem.
 *
 * @param {object} args
 * @param {object} args.problem - The current question object.
 * @param {number} args.level - Hint level 1–3 (the server clamps out-of-range values).
 * @returns {Promise<{title: string, hint: string, level?: number}>} Hint title and text;
 *   `level` is omitted by the demo fallback when no API key is configured.
 * @throws {Error} When the request fails (see postJSON).
 */
export async function fetchHint({ problem, level }) {
  return postJSON('/api/hint', { problem, level });
}
