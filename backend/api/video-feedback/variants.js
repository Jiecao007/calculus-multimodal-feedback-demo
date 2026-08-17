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

// Normalize an incoming variant descriptor into a stable, canonical shape. Accepts friendly
// aliases ('claude'/'chatgpt'/'gpt') and clamps Best-of-N. Used for both spawning and caching,
// so any field that changes output MUST appear here (and therefore in the cache key).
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

export function normalizeFeedbackVersion(value) {
  if (FEEDBACK_VERSIONS.has(value)) return value;
  return usesClaudeIncorrectFeedback() ? 'claude-five-section' : DEFAULT_FEEDBACK_VERSION;
}

export function cacheDirectoryFor(feedbackVersion) {
  // Existing tests and explicit deployments that set FEEDBACK_CACHE_DIR keep their exact
  // Version 1 location. The normal app uses the new review folder split by learning path.
  if (usesExplicitLegacyCacheDirectory && feedbackVersion === DEFAULT_FEEDBACK_VERSION) {
    return reviewCacheRoot;
  }
  return path.join(reviewCacheRoot, feedbackVersion);
}

export function shouldBypassFeedbackCache(problem) {
  const questionId = String(problem?.id || problem?.uuid || '').trim();
  if (!questionId) return false;

  const configuredIds = String(process.env.FEEDBACK_BYPASS_CACHE_QUESTION_IDS || '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  return configuredIds.includes('*') || configuredIds.includes(questionId);
}

export function configuredIncorrectFeedbackRuntime() {
  const feedbackModel = process.env.FEEDBACK_LLM_MODEL || '';
  const configuredProvider = String(process.env.FEEDBACK_LLM_PROVIDER || '').trim().toLowerCase();
  const provider = configuredProvider || (feedbackModel.startsWith('claude-') ? 'anthropic' : 'openai');
  const model = feedbackModel || (provider === 'anthropic'
    ? 'claude-opus-5'
    : (process.env.OPENAI_MODEL || ''));
  return { provider, model };
}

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

export function usesClaudeIncorrectFeedback() {
  return configuredIncorrectFeedbackRuntime().provider === 'anthropic';
}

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
