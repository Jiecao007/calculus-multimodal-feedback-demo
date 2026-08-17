/**
 * Thin wrapper around the /api endpoints, with safe error fallbacks so the
 * UI keeps working even when the backend / OpenAI key is missing.
 */
const API_BASE = import.meta.env.VITE_API_BASE || '';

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

export async function sendChat({ messages, problem, submission }) {
  return postJSON('/api/chat', { messages, problem, submission });
}

export async function fetchHint({ problem, level }) {
  return postJSON('/api/hint', { problem, level });
}
