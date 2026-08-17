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
