// HTTP-facing handlers: the main feedback entry, the rate-limit preflight check, the
// route prewarmer, and the serverless-style default handler.
import {
  hasPreGeneratedOpenResponseRoutes,
  preGeneratedOpenResponseRoutes,
} from '../open-response-categories.js';
import {
  DEFAULT_FEEDBACK_VERSION,
  ROUTE_PACK_DESIGN_VERSION,
} from './config.js';
import {
  acceptedFinalDesignVersions,
  cacheDirectoryFor,
  finalFeedbackCacheKey,
  normalizeFeedbackVersion,
  normalizeMultiAgentVariant,
  shouldBypassFeedbackCache,
} from './variants.js';
import {
  inFlightGenerations,
  readCachedFeedback,
  writeCachedFeedback,
} from './cache.js';
import {
  generateAdaptiveOpenResponse,
  generateBaseFeedback,
  generateLegacyFeedback,
} from './generate.js';

/**
 * Main feedback entry used by POST /api/video-feedback. Serves the cached final player
 * when one is acceptable, otherwise runs the adaptive open-response or legacy generation
 * path (spawning the paid Python pipeline) and caches the result. Concurrent identical
 * requests are deduplicated through the shared inFlightGenerations map. Multi-agent
 * requests and FEEDBACK_BYPASS_CACHE_QUESTION_IDS entries always generate fresh.
 *
 * @param {object} body - Request body.
 * @param {object} body.problem - Problem being answered; must carry an id for caching.
 * @param {number} body.selectedIndex - Chosen option index (any non-null for free-response).
 * @param {string} [body.studentResponse] - Free-response text, if any.
 * @param {string} [body.feedbackVersion] - Requested version; normalized before use.
 * @param {object} [body.variant] - Multi-agent variant descriptor (multi-agent only).
 * @returns {Promise<object>} Feedback record: {format: 'html', html, cached, source,
 *          designVersion, feedbackMode, ...} plus route/variant metadata by path.
 * @throws {Error} When problem/selectedIndex are missing, the problem has no id, or
 *         generation fails.
 */
export async function handleVideoFeedback({ problem, selectedIndex, studentResponse, feedbackVersion: requestedVersion, variant }) {
  if (!problem || selectedIndex == null) {
    throw new Error('Missing problem or selectedIndex');
  }

  const feedbackVersion = normalizeFeedbackVersion(requestedVersion);
  const normalizedVariant = feedbackVersion === 'multi-agent'
    ? normalizeMultiAgentVariant(variant)
    : null;
  const cacheDirectory = cacheDirectoryFor(feedbackVersion);
  const isAdaptiveOpenResponse = problem.type === 'free-response';
  const cacheKey = finalFeedbackCacheKey(
    problem,
    selectedIndex,
    studentResponse,
    isAdaptiveOpenResponse,
    feedbackVersion,
    normalizedVariant,
  );
  // The multi-agent comparison always generates fresh: it is a live A/B of provider/pattern
  // choices, so a cached result would defeat the point (and freeze the per-stage timings).
  const bypassCache = shouldBypassFeedbackCache(problem) || feedbackVersion === 'multi-agent';
  const usesStaticRoutes = isAdaptiveOpenResponse
    && feedbackVersion === DEFAULT_FEEDBACK_VERSION
    && hasPreGeneratedOpenResponseRoutes(problem);
  if (!bypassCache && !usesStaticRoutes) {
    const cached = await readCachedFeedback(cacheKey, {
      designVersions: acceptedFinalDesignVersions(problem, selectedIndex, studentResponse, feedbackVersion),
      cacheDirectory,
      includeSeed: true,
    });
    if (cached) return cached;
  }

  if (inFlightGenerations.has(cacheKey)) return inFlightGenerations.get(cacheKey);

  const generation = isAdaptiveOpenResponse
    ? generateAdaptiveOpenResponse({
      problem, selectedIndex, studentResponse, finalCacheKey: cacheKey,
      feedbackVersion, cacheDirectory, variant: normalizedVariant,
    })
    : generateLegacyFeedback({
      problem, selectedIndex, studentResponse, cacheKey, feedbackVersion, cacheDirectory,
      variant: normalizedVariant,
    });
  inFlightGenerations.set(cacheKey, generation);
  try {
    return await generation;
  } finally {
    inFlightGenerations.delete(cacheKey);
  }
}

/**
 * Rate-limit preflight for the same request body as handleVideoFeedback: predicts whether
 * the request would start fresh (expensive) generation. Fully static-routed questions,
 * requests already in flight, and acceptable cache hits report false; multi-agent and
 * cache-bypassed questions always report true. Read-only — never triggers generation.
 *
 * @param {object} [body] - Same shape as handleVideoFeedback's body; defaults to {}.
 * @returns {Promise<boolean>} True when handling the request would generate new feedback.
 */
export async function needsVideoFeedbackGeneration({
  problem, selectedIndex, studentResponse, feedbackVersion: requestedVersion, variant,
} = {}) {
  if (!problem || selectedIndex == null) return false;
  const feedbackVersion = normalizeFeedbackVersion(requestedVersion);
  if (
    problem.type === 'free-response'
    && feedbackVersion === DEFAULT_FEEDBACK_VERSION
    && hasPreGeneratedOpenResponseRoutes(problem)
  ) {
    // Runtime work is only a short classification followed by a route-cache read.
    return false;
  }
  const normalizedVariant = feedbackVersion === 'multi-agent'
    ? normalizeMultiAgentVariant(variant)
    : null;
  const cacheDirectory = cacheDirectoryFor(feedbackVersion);
  const isAdaptiveOpenResponse = problem.type === 'free-response';
  const cacheKey = finalFeedbackCacheKey(
    problem,
    selectedIndex,
    studentResponse,
    isAdaptiveOpenResponse,
    feedbackVersion,
    normalizedVariant,
  );
  if (inFlightGenerations.has(cacheKey)) return false;
  // Multi-agent always generates fresh, so it always counts as new work (and is rate-limited).
  if (shouldBypassFeedbackCache(problem) || feedbackVersion === 'multi-agent') return true;
  return !(await readCachedFeedback(cacheKey, {
    designVersions: acceptedFinalDesignVersions(problem, selectedIndex, studentResponse, feedbackVersion),
    cacheDirectory,
    includeSeed: true,
  }));
}

/**
 * Generate (or refresh) one pre-generated open-response route pack ahead of student
 * traffic — used by scripts, not HTTP. Runs the paid Python generator on the route's
 * representative example and writes the pack to the default version's cache.
 *
 * @param {object} problem - Problem whose static routes are configured.
 * @param {string} category - Route id to prewarm (e.g. 'slope_reciprocal').
 * @param {object} [options]
 * @param {boolean} [options.force] - Regenerate even when a cached pack exists
 *        (default false).
 * @returns {Promise<object>} The cached or freshly generated route-pack record, tagged
 *          with cacheRole/responseCategory/representativeResponse.
 * @throws {Error} When the category is not a configured route or generation fails.
 */
export async function prewarmOpenResponseRoute(problem, category, { force = false } = {}) {
  const route = preGeneratedOpenResponseRoutes(problem).find((item) => item.category === category);
  if (!route) throw new Error(`No pre-generated open-response route named ${category}.`);
  const feedbackVersion = DEFAULT_FEEDBACK_VERSION;
  const cacheDirectory = cacheDirectoryFor(feedbackVersion);
  if (!force) {
    const cached = await readCachedFeedback(route.cacheKey, {
      feedbackMode: route.feedbackMode,
      designVersions: [ROUTE_PACK_DESIGN_VERSION],
      cacheDirectory,
      includeSeed: false,
    });
    if (cached) return cached;
  }
  const generated = await generateBaseFeedback({
    problem,
    selectedIndex: 0,
    studentResponse: route.example,
    feedbackMode: route.feedbackMode,
    feedbackVersion,
    cacheDirectory,
  });
  const feedback = {
    ...generated,
    cacheRole: 'pre-generated-open-response-route',
    responseCategory: category,
    representativeResponse: route.example,
  };
  await writeCachedFeedback(route.cacheKey, feedback, cacheDirectory);
  return feedback;
}

/**
 * Serverless-style HTTP wrapper (CORS + method gate) around handleVideoFeedback.
 * POST body: {problem, selectedIndex, studentResponse, feedbackVersion, variant};
 * responds with the feedback record, 405 on other methods, or 500 {error} on failure.
 *
 * @param {object} req - Request with `method` and parsed JSON `body`.
 * @param {object} res - Response with setHeader/status/json/end.
 * @returns {Promise<void>} Resolves once the response is sent.
 */
export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const out = await handleVideoFeedback(req.body);
    res.json(out);
  } catch (err) {
    res.status(500).json({ error: err.message || 'video feedback failed' });
  }
}
