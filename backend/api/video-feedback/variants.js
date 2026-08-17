// Variant/version normalization, runtime (provider/model/design-version) resolution, and
// every cache-key function. Any field that changes generated output MUST appear in the
// relevant cache key.
import { createHash } from 'node:crypto';
import path from 'node:path';
import {
  ADAPTIVE_FEEDBACK_DESIGN_VERSION,
  CLAUDE_FEEDBACK_DESIGN_VERSION,
  DEFAULT_FEEDBACK_VERSION,
  FEEDBACK_VERSIONS,
  MULTI_AGENT_DESIGN_VERSION,
  OPENAI_FIVE_SECTION_DESIGN_VERSION,
  ROUTE_PACK_DESIGN_VERSION,
  multiAgentModelFor,
  multiAgentStage2ModelFor,
  reviewCacheRoot,
  usesExplicitLegacyCacheDirectory,
} from './config.js';
import { isCorrectResponse, normalizedStudentAnswer } from './problem.js';

/**
 * Normalize an incoming variant descriptor into a stable, canonical shape. Accepts friendly
 * aliases ('claude'/'chatgpt'/'gpt') and clamps Best-of-N. Used for both spawning and caching,
 * so any field that changes output MUST appear here (and therefore in the cache key).
 *
 * @param {object} [variant] - Raw variant from the client. Missing fields get defaults.
 * @param {string} [variant.stage1Provider] - 'anthropic'/'claude' → 'anthropic'; else 'openai'.
 * @param {string} [variant.stage2Provider] - Same aliases as stage1Provider.
 * @param {string} [variant.pattern] - 'best-of-n' or anything else (→ 'single').
 * @param {number} [variant.stage1N] - Best-of-N count; clamped to 2–5, forced to 1 for single.
 * @returns {{stage1Provider: string, stage2Provider: string, pattern: string, stage1N: number,
 *            stage1Model: string, stage2Model: string}} Canonical variant with per-stage
 *          model ids resolved from config.
 */
export function normalizeMultiAgentVariant(variant = {}) {
  const provider = (value) => {
    const normalized = String(value || '').trim().toLowerCase();
    return (normalized === 'anthropic' || normalized === 'claude') ? 'anthropic' : 'openai';
  };
  const stage1Provider = provider(variant.stage1Provider);
  const stage2Provider = provider(variant.stage2Provider);
  const pattern = String(variant.pattern || '').trim().toLowerCase() === 'best-of-n'
    ? 'best-of-n'
    : 'single';
  const stage1N = pattern === 'best-of-n'
    ? Math.min(5, Math.max(2, Number.parseInt(variant.stage1N, 10) || 3))
    : 1;
  return {
    stage1Provider,
    stage2Provider,
    pattern,
    stage1N,
    stage1Model: multiAgentModelFor(stage1Provider),
    stage2Model: multiAgentStage2ModelFor(stage2Provider),
  };
}

/**
 * Coerce a requested feedback version onto the supported FEEDBACK_VERSIONS set.
 *
 * @param {string} [value] - Requested version id from the client.
 * @returns {string} `value` if supported; otherwise 'claude-five-section' when the env
 *          configures a Claude incorrect-feedback provider, else DEFAULT_FEEDBACK_VERSION.
 */
export function normalizeFeedbackVersion(value) {
  if (FEEDBACK_VERSIONS.has(value)) return value;
  return usesClaudeIncorrectFeedback() ? 'claude-five-section' : DEFAULT_FEEDBACK_VERSION;
}

/**
 * Resolve the on-disk cache directory for a feedback version. Existing tests and explicit
 * deployments that set FEEDBACK_CACHE_DIR keep their exact Version 1 location; the normal
 * app uses the review folder split by feedback version.
 *
 * @param {string} feedbackVersion - Normalized feedback version id.
 * @returns {string} Absolute directory path where this version's cache entries live.
 */
export function cacheDirectoryFor(feedbackVersion) {
  if (usesExplicitLegacyCacheDirectory && feedbackVersion === DEFAULT_FEEDBACK_VERSION) {
    return reviewCacheRoot;
  }
  return path.join(reviewCacheRoot, feedbackVersion);
}

/**
 * Report whether cached feedback must be skipped for this problem, per the
 * FEEDBACK_BYPASS_CACHE_QUESTION_IDS env list ('*' bypasses every question).
 *
 * @param {object} [problem] - Problem whose `id` (or `uuid`) is checked against the list.
 * @returns {boolean} True when generation should ignore existing cache entries.
 */
export function shouldBypassFeedbackCache(problem) {
  const questionId = String(problem?.id || problem?.uuid || '').trim();
  if (!questionId) return false;

  const configuredIds = String(process.env.FEEDBACK_BYPASS_CACHE_QUESTION_IDS || '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  return configuredIds.includes('*') || configuredIds.includes(questionId);
}

/**
 * Read the env-configured provider/model pair used for single-path incorrect feedback.
 * Provider comes from FEEDBACK_LLM_PROVIDER, or is inferred from a claude-* model name.
 *
 * @returns {{provider: string, model: string}} 'anthropic' or 'openai' plus the model id
 *          ('' when OpenAI is selected but no model env is set).
 */
export function configuredIncorrectFeedbackRuntime() {
  const feedbackModel = process.env.FEEDBACK_LLM_MODEL || '';
  const configuredProvider = String(process.env.FEEDBACK_LLM_PROVIDER || '').trim().toLowerCase();
  const provider = configuredProvider || (feedbackModel.startsWith('claude-') ? 'anthropic' : 'openai');
  const model = feedbackModel || (provider === 'anthropic'
    ? 'claude-opus-5'
    : (process.env.OPENAI_MODEL || ''));
  return { provider, model };
}

/**
 * Resolve the provider, model, and cache design version used to generate feedback for a
 * given mode/version combination. For 'multi-agent', provider is the sentinel 'multi-agent'
 * and model is null because each stage picks its own model from the variant.
 *
 * @param {string} feedbackMode - 'correct' or 'incorrect'.
 * @param {string} [feedbackVersion] - Normalized feedback version; defaults to
 *        DEFAULT_FEEDBACK_VERSION.
 * @returns {{provider: string, model: ?string, designVersion: number}} Runtime descriptor;
 *          designVersion is the value cache entries must carry to be accepted.
 */
export function feedbackRuntime(feedbackMode, feedbackVersion = DEFAULT_FEEDBACK_VERSION) {
  if (feedbackVersion === 'multi-agent') {
    // Provider/model are decided per stage inside generateBaseFeedback from the variant.
    return { provider: 'multi-agent', model: null, designVersion: MULTI_AGENT_DESIGN_VERSION };
  }
  if (feedbackMode === 'correct') {
    return {
      provider: 'openai',
      model: process.env.CORRECT_FEEDBACK_MODEL || 'gpt-5.5',
      designVersion: ROUTE_PACK_DESIGN_VERSION,
    };
  }
  const configuredOpenAIModel = String(process.env.FEEDBACK_LLM_MODEL || '').startsWith('claude-')
    ? ''
    : process.env.FEEDBACK_LLM_MODEL;
  if (feedbackVersion === 'openai-five-section') {
    return {
      provider: 'openai',
      model: configuredOpenAIModel || process.env.OPENAI_MODEL || 'gpt-5.5',
      designVersion: OPENAI_FIVE_SECTION_DESIGN_VERSION,
    };
  }
  if (feedbackVersion === 'openai-four-section') {
    return {
      provider: 'openai',
      model: configuredOpenAIModel || process.env.OPENAI_MODEL || 'gpt-5.5',
      designVersion: ROUTE_PACK_DESIGN_VERSION,
    };
  }
  const { provider, model } = configuredIncorrectFeedbackRuntime();
  return {
    provider,
    model,
    designVersion: provider === 'anthropic'
      ? CLAUDE_FEEDBACK_DESIGN_VERSION
      : ROUTE_PACK_DESIGN_VERSION,
  };
}

/**
 * Report whether the env configures Claude as the single-path incorrect-feedback provider.
 *
 * @returns {boolean} True when configuredIncorrectFeedbackRuntime() resolves to 'anthropic'.
 */
export function usesClaudeIncorrectFeedback() {
  return configuredIncorrectFeedbackRuntime().provider === 'anthropic';
}

/**
 * Cache key for Version 1 (openai-four-section) feedback: question id + normalized student
 * answer (+ optional feedbackRevision). Deliberately model/version independent so seeded
 * entries survive model changes.
 *
 * @param {object} problem - Problem; must carry `id` or `uuid`. `feedbackRevision` busts
 *        the key when content changes.
 * @param {number} selectedIndex - Chosen option index (ignored for free-response).
 * @param {string} [studentResponse] - Free-response text, if any.
 * @returns {string} Hex SHA-256 cache key.
 * @throws {Error} When the problem has no id/uuid.
 */
export function legacyFeedbackCacheKey(problem, selectedIndex, studentResponse) {
  const questionId = String(problem?.id || problem?.uuid || '');
  if (!questionId) throw new Error('Feedback caching requires a problem id.');
  const studentAnswer = normalizedStudentAnswer(problem, selectedIndex, studentResponse);
  const contentRevision = String(problem?.feedbackRevision || '').trim();
  return createHash('sha256')
    .update(JSON.stringify({
      questionId,
      studentAnswer,
      ...(contentRevision ? { contentRevision } : {}),
    }))
    .digest('hex');
}

/**
 * Cache key for the Claude five-section players. Unlike the legacy key it also hashes the
 * configured Claude model, the Claude design version, and a cache role, so exact and
 * adaptive entries never collide.
 *
 * @param {object} problem - Problem; must carry `id` or `uuid`.
 * @param {number} selectedIndex - Chosen option index (ignored for free-response).
 * @param {string} [studentResponse] - Free-response text, if any.
 * @param {string} cacheRole - Entry role, e.g. 'claude-exact-feedback' or
 *        'claude-adaptive-final-feedback'.
 * @returns {string} Hex SHA-256 cache key.
 * @throws {Error} When the problem has no id/uuid.
 */
export function claudeFeedbackCacheKey(problem, selectedIndex, studentResponse, cacheRole) {
  const questionId = String(problem?.id || problem?.uuid || '');
  if (!questionId) throw new Error('Feedback caching requires a problem id.');
  const studentAnswer = normalizedStudentAnswer(problem, selectedIndex, studentResponse);
  const contentRevision = String(problem?.feedbackRevision || '').trim();
  const { model } = configuredIncorrectFeedbackRuntime();
  return createHash('sha256')
    .update(JSON.stringify({
      cacheRole,
      provider: 'anthropic',
      model,
      designVersion: CLAUDE_FEEDBACK_DESIGN_VERSION,
      questionId,
      studentAnswer,
      ...(contentRevision ? { contentRevision } : {}),
    }))
    .digest('hex');
}

/**
 * Cache key for a multi-agent comparison run. Hashes every field of the normalized variant
 * (providers, models, pattern, N) so each provider/pattern combination caches separately.
 * Note: multi-agent responses are not written to cache, but the key still scopes the
 * in-flight dedup map.
 *
 * @param {object} problem - Problem; must carry `id` or `uuid`.
 * @param {number} selectedIndex - Chosen option index (ignored for free-response).
 * @param {string} [studentResponse] - Free-response text, if any.
 * @param {object} [variant] - Raw variant; normalized via normalizeMultiAgentVariant.
 * @returns {string} Hex SHA-256 cache key.
 * @throws {Error} When the problem has no id/uuid.
 */
export function multiAgentFeedbackCacheKey(problem, selectedIndex, studentResponse, variant) {
  const questionId = String(problem?.id || problem?.uuid || '');
  if (!questionId) throw new Error('Feedback caching requires a problem id.');
  const studentAnswer = normalizedStudentAnswer(problem, selectedIndex, studentResponse);
  const contentRevision = String(problem?.feedbackRevision || '').trim();
  const v = normalizeMultiAgentVariant(variant);
  return createHash('sha256')
    .update(JSON.stringify({
      cacheRole: 'multi-agent-feedback',
      designVersion: MULTI_AGENT_DESIGN_VERSION,
      stage1Provider: v.stage1Provider,
      stage1Model: v.stage1Model,
      stage2Provider: v.stage2Provider,
      stage2Model: v.stage2Model,
      pattern: v.pattern,
      stage1N: v.stage1N,
      questionId,
      studentAnswer,
      ...(contentRevision ? { contentRevision } : {}),
    }))
    .digest('hex');
}

/**
 * Cache key for the adaptive open-response final player (route pack + response-specific
 * Section 1). Delegates to the version-specific key scheme: Claude five-section reuses
 * claudeFeedbackCacheKey; the OpenAI versions hash a version-specific cache role and
 * design version.
 *
 * @param {object} problem - Problem; must carry `id` or `uuid`.
 * @param {number} selectedIndex - Chosen option index (ignored for free-response).
 * @param {string} [studentResponse] - Free-response text, if any.
 * @param {string} [requestedVersion] - Feedback version; normalized before dispatch.
 * @returns {string} Hex SHA-256 cache key.
 * @throws {Error} When the problem has no id/uuid.
 */
export function adaptiveFeedbackCacheKey(problem, selectedIndex, studentResponse, requestedVersion) {
  const feedbackVersion = normalizeFeedbackVersion(requestedVersion);
  if (feedbackVersion === 'claude-five-section') {
    return claudeFeedbackCacheKey(
      problem,
      selectedIndex,
      studentResponse,
      'claude-adaptive-final-feedback',
    );
  }
  const questionId = String(problem?.id || problem?.uuid || '');
  if (!questionId) throw new Error('Feedback caching requires a problem id.');
  const studentAnswer = normalizedStudentAnswer(problem, selectedIndex, studentResponse);
  const contentRevision = String(problem?.feedbackRevision || '').trim();
  if (feedbackVersion === 'openai-five-section') {
    return createHash('sha256')
      .update(JSON.stringify({
        cacheRole: 'openai-five-section-adaptive-feedback',
        designVersion: OPENAI_FIVE_SECTION_DESIGN_VERSION,
        questionId,
        studentAnswer,
        ...(contentRevision ? { contentRevision } : {}),
      }))
      .digest('hex');
  }
  return createHash('sha256')
    .update(JSON.stringify({
      cacheRole: 'adaptive-open-response',
      designVersion: ADAPTIVE_FEEDBACK_DESIGN_VERSION,
      questionId,
      studentAnswer,
      ...(contentRevision ? { contentRevision } : {}),
    }))
    .digest('hex');
}

/**
 * Single entry point for the cache key of the final feedback a student sees. Dispatches to
 * the version-specific key functions (multi-agent, Claude, OpenAI five-section) and to the
 * adaptive vs. legacy scheme for the default version.
 *
 * @param {object} problem - Problem; must carry `id` or `uuid`.
 * @param {number} selectedIndex - Chosen option index (ignored for free-response).
 * @param {string} [studentResponse] - Free-response text, if any.
 * @param {boolean} isAdaptiveOpenResponse - True for free-response problems, which get the
 *        adaptive (route-pack-composed) key scheme.
 * @param {string} [requestedVersion] - Feedback version; normalized before dispatch.
 * @param {object} [variant] - Multi-agent variant; only used when the version is 'multi-agent'.
 * @returns {string} Hex SHA-256 cache key.
 * @throws {Error} When the problem has no id/uuid.
 */
export function finalFeedbackCacheKey(problem, selectedIndex, studentResponse, isAdaptiveOpenResponse, requestedVersion, variant) {
  const feedbackVersion = normalizeFeedbackVersion(requestedVersion);
  if (feedbackVersion === 'multi-agent') {
    return multiAgentFeedbackCacheKey(problem, selectedIndex, studentResponse, variant);
  }
  if (feedbackVersion === 'claude-five-section') {
    return claudeFeedbackCacheKey(
      problem,
      selectedIndex,
      studentResponse,
      isAdaptiveOpenResponse ? 'claude-adaptive-final-feedback' : 'claude-exact-feedback',
    );
  }
  if (feedbackVersion === 'openai-five-section') {
    const questionId = String(problem?.id || problem?.uuid || '');
    const studentAnswer = normalizedStudentAnswer(problem, selectedIndex, studentResponse);
    const contentRevision = String(problem?.feedbackRevision || '').trim();
    return createHash('sha256').update(JSON.stringify({
      cacheRole: isAdaptiveOpenResponse
        ? 'openai-five-section-adaptive-feedback'
        : 'openai-five-section-exact-feedback',
      designVersion: OPENAI_FIVE_SECTION_DESIGN_VERSION,
      questionId,
      studentAnswer,
      ...(contentRevision ? { contentRevision } : {}),
    })).digest('hex');
  }
  return isAdaptiveOpenResponse
    ? adaptiveFeedbackCacheKey(problem, selectedIndex, studentResponse, feedbackVersion)
    : legacyFeedbackCacheKey(problem, selectedIndex, studentResponse);
}

/**
 * List the cache designVersion values a cached final-feedback entry may carry and still be
 * served for this request. Correct responses use the compact route-pack player while
 * incorrect ones use the version-specific player, and free-response questions accept both
 * because the remote route classifier can out-vote the lightweight local correctness check.
 *
 * @param {object} problem - Problem; `type` decides the free-response branches.
 * @param {number} selectedIndex - Chosen option index (ignored for free-response).
 * @param {string} [studentResponse] - Free-response text, if any.
 * @param {string} [requestedVersion] - Feedback version; normalized before dispatch.
 * @returns {number[]} Acceptable design versions for readCachedFeedback.
 */
export function acceptedFinalDesignVersions(problem, selectedIndex, studentResponse, requestedVersion) {
  const feedbackVersion = normalizeFeedbackVersion(requestedVersion);
  if (feedbackVersion === 'multi-agent') {
    return [MULTI_AGENT_DESIGN_VERSION];
  }
  if (feedbackVersion === 'openai-five-section') {
    if (problem?.type === 'free-response') {
      // The route classifier may recognize a correct response more accurately than the
      // lightweight local matcher, in which case the compact correct player is design v3.
      return [ROUTE_PACK_DESIGN_VERSION, OPENAI_FIVE_SECTION_DESIGN_VERSION];
    }
    return [isCorrectResponse(problem, selectedIndex, studentResponse)
      ? ROUTE_PACK_DESIGN_VERSION
      : OPENAI_FIVE_SECTION_DESIGN_VERSION];
  }
  if (feedbackVersion !== 'claude-five-section') {
    return [problem?.type === 'free-response'
      ? ADAPTIVE_FEEDBACK_DESIGN_VERSION
      : ROUTE_PACK_DESIGN_VERSION];
  }
  if (problem?.type === 'free-response') {
    // The route classifier can recognize a correct free response more accurately than the
    // lightweight local checker. Correct responses retain the OpenAI adaptive player (v5),
    // while incorrect responses use the Claude five-section player (v6).
    return [ROUTE_PACK_DESIGN_VERSION, ADAPTIVE_FEEDBACK_DESIGN_VERSION, CLAUDE_FEEDBACK_DESIGN_VERSION];
  }
  return [isCorrectResponse(problem, selectedIndex, studentResponse)
    ? ROUTE_PACK_DESIGN_VERSION
    : CLAUDE_FEEDBACK_DESIGN_VERSION];
}
