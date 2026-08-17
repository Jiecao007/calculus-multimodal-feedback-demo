// Generation core: builds the Python CLI invocation, composes adaptive Section 1 onto
// cached route packs, and orchestrates route-pack / adaptive / legacy generation paths.
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  resolveOpenResponseRoute,
  UNCATEGORIZED_OPEN_RESPONSE,
} from '../open-response-categories.js';
import {
  ADAPTIVE_FEEDBACK_DESIGN_VERSION,
  DEFAULT_FEEDBACK_VERSION,
  ROUTE_PACK_DESIGN_VERSION,
  generatorPath,
  reviewCacheRoot,
} from './config.js';
import {
  cacheDirectoryFor,
  feedbackRuntime,
  legacyFeedbackCacheKey,
  normalizeMultiAgentVariant,
} from './variants.js';
import {
  correctAnswer,
  isCorrectResponse,
  optionLabels,
  studentResponseFor,
  writeFeedbackImagesManifest,
} from './problem.js';
import { readCachedFeedback, writeCachedFeedback } from './cache.js';
import { runPython } from './python.js';

function jsonForInlineScript(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Replace only Section 1 narration in the cached route player. This deliberately leaves
 * the original player DOM and left/right layout unchanged. The pre-generated route visual,
 * Sections 2-4, controls, and later audio are untouched.
 */
export function composeAdaptiveFeedbackHtml(routeHtml, diagnosis) {
  if (!routeHtml || !diagnosis) return routeHtml;
  const scriptMarker = '/* ===== optional concept dialogs';
  if (!routeHtml.includes(scriptMarker)) {
    throw new Error('Cached route pack is incompatible with adaptive Section 1 composition.');
  }

  const safeDiagnosis = {
    evidenceQuote: String(diagnosis.evidenceQuote || '').slice(0, 180),
    productivePart: String(diagnosis.productivePart || '').slice(0, 600),
    firstDecisiveIssue: String(diagnosis.firstDecisiveIssue || '').slice(0, 600),
    teachingBridge: String(diagnosis.teachingBridge || '').slice(0, 600),
    section1Headline: String(diagnosis.section1Headline || 'Your response').slice(0, 100),
    section1Narration: String(diagnosis.section1Narration || diagnosis.teachingBridge || '').slice(0, 1200),
    verdict: diagnosis.verdict,
  };
  const bootstrap = `const ADAPTIVE_SECTION_ONE = ${jsonForInlineScript(safeDiagnosis)};
(function installAdaptiveSectionOne() {
  const scene = document.querySelector('#screen .scene[data-scene="s1"]');
  if (!scene || !STEPS.length) return;
  const tag = scene.querySelector('.scene-tag');
  if (tag) tag.textContent = '1 · Your response';

  STEPS[0].text = ADAPTIVE_SECTION_ONE.section1Narration;
  // Only Section 1 changed. Use browser TTS for its new narration; cached studio audio
  // remains available for every pre-generated later section.
  if (AUDIO && Object.prototype.hasOwnProperty.call(AUDIO, '0')) delete AUDIO['0'];
})();

`;

  return routeHtml.replace(scriptMarker, `${bootstrap}${scriptMarker}`);
}

export function feedbackModeFor(problem, selectedIndex, studentResponse, route) {
  if (route?.feedbackMode) return route.feedbackMode;
  if (route?.verdict) return route.verdict === 'correct' ? 'correct' : 'incorrect';
  return isCorrectResponse(problem, selectedIndex, studentResponse) ? 'correct' : 'incorrect';
}

export async function generateBaseFeedback({
  problem,
  selectedIndex,
  studentResponse,
  feedbackMode,
  feedbackVersion = DEFAULT_FEEDBACK_VERSION,
  cacheDirectory = cacheDirectoryFor(feedbackVersion),
  variant = null,
}) {
  const runtime = feedbackRuntime(feedbackMode, feedbackVersion);
  const configuredModel = runtime.model;
  const llmProvider = runtime.provider;
  const isMultiAgent = feedbackVersion === 'multi-agent';
  const maVariant = isMultiAgent ? normalizeMultiAgentVariant(variant) : null;
  const reusableVersionOne = feedbackVersion === 'openai-five-section'
    ? await readCachedFeedback(
      legacyFeedbackCacheKey(problem, selectedIndex, studentResponse),
      {
        feedbackMode,
        designVersions: [ROUTE_PACK_DESIGN_VERSION],
        cacheDirectory: cacheDirectoryFor(DEFAULT_FEEDBACK_VERSION),
        includeSeed: true,
      },
    )
    : null;

  // Correct responses do not need the extra correction gate. Version 2 can reuse the
  // complete compact Version 1 player without another model or TTS call.
  if (reusableVersionOne && feedbackMode === 'correct') {
    return {
      ...reusableVersionOne,
      source: 'openai-version-one-reuse',
      cached: false,
      feedbackVersion,
      cacheRole: 'openai-five-section-correct-version-one-reuse',
    };
  }

  const hasProviderKey = (provider) => (provider === 'anthropic'
    ? Boolean(process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_API_KEY)
    : Boolean(process.env.OPENAI_API_KEY));
  if (isMultiAgent) {
    if (!hasProviderKey(maVariant.stage1Provider) || !hasProviderKey(maVariant.stage2Provider)) {
      throw new Error(
        'Multi-agent feedback needs an API key for each stage provider: OPENAI_API_KEY for '
        + 'ChatGPT stages, and CLAUDE_API_KEY or ANTHROPIC_API_KEY for Claude stages.',
      );
    }
  } else if (llmProvider === 'anthropic' && !hasProviderKey('anthropic')) {
    throw new Error('Claude feedback generation requires CLAUDE_API_KEY or ANTHROPIC_API_KEY.');
  } else if (llmProvider === 'openai' && !hasProviderKey('openai')) {
    throw new Error('OpenAI feedback generation requires OPENAI_API_KEY.');
  }

  const outputPath = path.join(
    os.tmpdir(),
    `learnvia-feedback-${Date.now()}-${Math.random().toString(16).slice(2)}.html`
  );
  const metaOutPath = isMultiAgent
    ? path.join(
      os.tmpdir(),
      `learnvia-meta-${Date.now()}-${Math.random().toString(16).slice(2)}.json`,
    )
    : null;
  const versionOneHtmlPath = reusableVersionOne
    ? path.join(
      os.tmpdir(),
      `learnvia-version-one-${Date.now()}-${Math.random().toString(16).slice(2)}.html`,
    )
    : null;
  const imageManifestPath = await writeFeedbackImagesManifest(problem);
  const workedExampleCacheDirectory = feedbackVersion.startsWith('openai-')
    ? path.join(reviewCacheRoot, 'openai-shared', 'worked-examples')
    : path.join(cacheDirectory, 'worked-examples');

  const args = [
    generatorPath,
    '--question', problem.question || '',
    '--answer', correctAnswer(problem),
    '--response', studentResponseFor(problem, selectedIndex, studentResponse),
    '--type', problem.type === 'free-response' ? 'open' : 'mcq',
    '--out', outputPath,
    '--tts', process.env.FEEDBACK_TTS_PROVIDER || 'openai',
    '--llm', isMultiAgent ? maVariant.stage1Provider : llmProvider,
    '--feedback-version', feedbackVersion,
    '--worked-example-cache-dir', workedExampleCacheDirectory,
  ];

  const options = optionLabels(problem);
  if (options.length) args.push('--options', ...options);
  if (imageManifestPath) args.push('--images-json', imageManifestPath);
  if (versionOneHtmlPath) {
    await fs.writeFile(versionOneHtmlPath, reusableVersionOne.html, 'utf8');
    args.push('--version-one-html', versionOneHtmlPath);
  }

  const knowledgePoints = [problem.topic, problem.skill, problem.feedbackGuidance].filter(Boolean);
  if (knowledgePoints.length) args.push('--knowledge-points', ...knowledgePoints);
  if (feedbackMode === 'correct' && !isMultiAgent) args.push('--correct-response');

  if (isMultiAgent) {
    args.push(
      '--stage1-llm', maVariant.stage1Provider,
      '--stage1-model', maVariant.stage1Model,
      '--stage2-llm', maVariant.stage2Provider,
      '--stage2-model', maVariant.stage2Model,
      '--stage1-pattern', maVariant.pattern,
      '--stage1-n', String(maVariant.stage1N),
    );
  } else {
    if (configuredModel) {
      args.push('--llm-model', configuredModel);
    }
    const feedbackBaseUrl = llmProvider === 'anthropic'
      ? process.env.ANTHROPIC_BASE_URL
      : process.env.OPENAI_BASE_URL;
    if (feedbackBaseUrl) args.push('--llm-base-url', feedbackBaseUrl);
  }

  try {
    await runPython(args, {
      TTS_PROVIDER: process.env.FEEDBACK_TTS_PROVIDER || 'openai',
      FEEDBACK_PIPELINE: process.env.FEEDBACK_PIPELINE || 'monolithic',
      ...(metaOutPath ? { FEEDBACK_META_DUMP_PATH: metaOutPath } : {}),
    });
    let multiAgentMeta = null;
    if (metaOutPath) {
      try {
        multiAgentMeta = JSON.parse(await fs.readFile(metaOutPath, 'utf8'));
      } catch (error) {
        console.warn('multi-agent meta read failed:', error.message);
        multiAgentMeta = { error: `Metadata generation failed: ${error.message}` };
      }
    }
    return {
      source: reusableVersionOne
        ? 'openai-version-one-reuse-generator'
        : 'colleague-python-generator',
      cached: false,
      designVersion: runtime.designVersion,
      feedbackMode,
      feedbackVersion,
      questionId: String(problem?.id || problem?.uuid || ''),
      selectedIndex,
      studentResponse: studentResponseFor(problem, selectedIndex, studentResponse),
      format: 'html',
      title: problem.title || 'Generated feedback',
      html: await fs.readFile(outputPath, 'utf8'),
      ...(multiAgentMeta ? { multiAgentMeta } : {}),
    };
  } finally {
    await fs.unlink(outputPath).catch(() => {});
    if (imageManifestPath) await fs.unlink(imageManifestPath).catch(() => {});
    if (versionOneHtmlPath) await fs.unlink(versionOneHtmlPath).catch(() => {});
    if (metaOutPath) await fs.unlink(metaOutPath).catch(() => {});
  }
}

export async function routePackFor({
  problem, selectedIndex, studentResponse, route, feedbackMode,
  feedbackVersion, cacheDirectory,
}) {
  if (!route?.cacheKey || !route?.example) {
    const exactCachedFeedback = await readCachedFeedback(
      legacyFeedbackCacheKey(problem, selectedIndex, studentResponse),
      {
        feedbackMode,
        designVersions: [ROUTE_PACK_DESIGN_VERSION],
        cacheDirectory,
      },
    );
    if (exactCachedFeedback) return exactCachedFeedback;
    return generateBaseFeedback({
      problem, selectedIndex, studentResponse, feedbackMode, feedbackVersion, cacheDirectory,
    });
  }

  const cachedRoute = await readCachedFeedback(route.cacheKey, {
    feedbackMode,
    designVersions: [ROUTE_PACK_DESIGN_VERSION],
    cacheDirectory,
  });
  if (cachedRoute) return cachedRoute;

  const generatedRoute = await generateBaseFeedback({
    problem,
    selectedIndex,
    studentResponse: route.example,
    feedbackMode,
    feedbackVersion,
    cacheDirectory,
  });
  await writeCachedFeedback(route.cacheKey, {
    ...generatedRoute,
    cacheRole: 'open-response-route-pack',
    responseCategory: route.category,
  }, cacheDirectory);
  return generatedRoute;
}

export async function generateAdaptiveOpenResponse({
  problem,
  selectedIndex,
  studentResponse,
  finalCacheKey,
  feedbackVersion,
  cacheDirectory,
  variant = null,
}) {
  const route = await resolveOpenResponseRoute(problem, studentResponse);
  const feedbackMode = feedbackModeFor(problem, selectedIndex, studentResponse, route);
  if (feedbackVersion === DEFAULT_FEEDBACK_VERSION && route?.staticFeedback) {
    const routePack = await routePackFor({
      problem,
      selectedIndex,
      studentResponse,
      route,
      feedbackMode,
      feedbackVersion,
      cacheDirectory,
    });
    return {
      ...routePack,
      source: routePack.cached ? 'pre-generated-open-response-cache' : routePack.source,
      cached: Boolean(routePack.cached),
      cacheRole: 'pre-generated-open-response-route',
      responseCategory: route.category,
      diagnosisSource: route.source || 'local-fallback',
      routeCacheKey: route.cacheKey,
    };
  }
  if (feedbackVersion !== DEFAULT_FEEDBACK_VERSION) {
    const isMultiAgent = feedbackVersion === 'multi-agent';
    const generated = await generateBaseFeedback({
      problem,
      selectedIndex,
      studentResponse,
      // The multi-agent comparison always authors the incorrect four-section arc, since its
      // whole point is contrasting Stage 1/Stage 2 provider choices on a diagnosed error.
      feedbackMode: isMultiAgent ? 'incorrect' : feedbackMode,
      feedbackVersion,
      cacheDirectory,
      variant,
    });
    const feedback = {
      ...generated,
      source: isMultiAgent
        ? 'multi-agent-generator'
        : (feedbackVersion === 'claude-five-section'
          ? 'claude-five-section-generator'
          : 'openai-five-section-generator'),
      cacheRole: isMultiAgent
        ? 'multi-agent-feedback'
        : `${feedbackVersion}-adaptive-final-feedback`,
      responseCategory: route?.category || UNCATEGORIZED_OPEN_RESPONSE,
      diagnosisSource: route?.source || 'local-fallback',
      ...(isMultiAgent ? { variant: normalizeMultiAgentVariant(variant) } : {}),
    };
    // Multi-agent runs are never cached — every request is a fresh comparison.
    if (!isMultiAgent) await writeCachedFeedback(finalCacheKey, feedback, cacheDirectory);
    return feedback;
  }
  const routePack = await routePackFor({
    problem,
    selectedIndex,
    studentResponse,
    route,
    feedbackMode,
    feedbackVersion,
    cacheDirectory,
  });
  const feedback = {
    ...routePack,
    source: 'adaptive-open-response-composer',
    cached: false,
    cacheRole: 'adaptive-final-feedback',
    designVersion: ADAPTIVE_FEEDBACK_DESIGN_VERSION,
    feedbackMode,
    responseCategory: route?.category || UNCATEGORIZED_OPEN_RESPONSE,
    diagnosisSource: route?.source || 'local-fallback',
    routeCacheKey: route?.cacheKey || null,
    html: composeAdaptiveFeedbackHtml(routePack.html, route),
  };
  await writeCachedFeedback(finalCacheKey, feedback, cacheDirectory);
  return feedback;
}

export async function generateLegacyFeedback({
  problem, selectedIndex, studentResponse, cacheKey, feedbackVersion, cacheDirectory, variant = null,
}) {
  const isMultiAgent = feedbackVersion === 'multi-agent';
  const feedbackMode = isMultiAgent || !isCorrectResponse(problem, selectedIndex, studentResponse)
    ? 'incorrect'
    : 'correct';
  const feedback = await generateBaseFeedback({
    problem, selectedIndex, studentResponse, feedbackMode, feedbackVersion, cacheDirectory, variant,
  });
  if (isMultiAgent) {
    feedback.source = 'multi-agent-generator';
    feedback.cacheRole = 'multi-agent-feedback';
    feedback.variant = normalizeMultiAgentVariant(variant);
    // Multi-agent runs are never cached — every request is a fresh comparison.
    return feedback;
  }
  await writeCachedFeedback(cacheKey, feedback, cacheDirectory);
  return feedback;
}
