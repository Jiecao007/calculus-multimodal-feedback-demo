/**
 * Generate (or fetch from cache) an HTML feedback player for a submitted answer.
 * POSTs { problem, selectedIndex, studentResponse, feedbackVersion, variant } to
 * /api/video-feedback.
 *
 * @param {object} args
 * @param {object} args.problem - The question object (id, type, question, options…);
 *   the server rejects the request when it is missing.
 * @param {number} args.selectedIndex - Chosen option index (0 for free-response questions).
 * @param {string} [args.studentResponse] - Free-response text, when the question has one.
 * @param {string} [args.feedbackVersion] - Pipeline id: 'openai-four-section',
 *   'openai-five-section', or 'multi-agent'.
 * @param {?object} [args.variant] - Multi-agent variant descriptor ({pattern,
 *   stage1Provider, stage2Provider, stage1N}); null/omitted outside the comparison grid.
 * @returns {Promise<object>} Player payload: { format: 'html', html, source, cached, … }.
 *   Multi-agent runs add `multiAgentMeta` (stage timings, tokens, blueprint); other
 *   metadata fields (cacheRole, responseCategory, …) vary by pipeline and are optional.
 * @throws {Error} On non-2xx responses, using the server's `error` message when present.
 */
export async function fetchVideoFeedback({ problem, selectedIndex, studentResponse, feedbackVersion, variant }) {
  const response = await fetch('/api/video-feedback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ problem, selectedIndex, studentResponse, feedbackVersion, variant }),
  });

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || 'Could not generate video feedback');
  }

  return response.json();
}
