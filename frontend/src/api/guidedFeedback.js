/**
 * Request "knowledge needed / reasoning path" guided feedback for a submitted answer.
 * POSTs { problem, selectedIndex } to /api/guided-feedback.
 *
 * @param {object} args
 * @param {object} args.problem - The question object (type, options, correctIndex, topic,
 *   skill, id…); the server rejects the request when it is missing.
 * @param {number} args.selectedIndex - Index of the option the student chose.
 * @returns {Promise<{source: string, knowledgeNeeded: string, reasoningPath: string}>}
 *   `source` is 'openai' for a live generation, 'fallback' for the canned server copy.
 * @throws {Error} On non-2xx responses, using the server's `error` message when present.
 */
export async function fetchGuidedFeedback({ problem, selectedIndex }) {
  const response = await fetch('/api/guided-feedback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ problem, selectedIndex }),
  });

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || 'Could not generate guided feedback');
  }

  return response.json();
}
