import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  hasPreGeneratedOpenResponseRoutes,
  preGeneratedOpenResponseRoutes,
  resolveOpenResponseRoute,
  UNCATEGORIZED_OPEN_RESPONSE,
} from './open-response-categories.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const generatorPath = path.join(projectRoot, 'feedback_generator', 'generate_feedback.py');
const reviewCacheRoot = process.env.FEEDBACK_CACHE_DIR
  ? path.resolve(process.env.FEEDBACK_CACHE_DIR)
  : path.join(projectRoot, 'feedback_review_cache');
const usesExplicitLegacyCacheDirectory = Boolean(process.env.FEEDBACK_CACHE_DIR);
const seedCacheDir = path.join(projectRoot, 'feedback_cache_seed');
const inFlightGenerations = new Map();
const MAX_FEEDBACK_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_FEEDBACK_IMAGES_BYTES = 12 * 1024 * 1024;
const FEEDBACK_IMAGE_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const DEFAULT_FEEDBACK_IMAGE_HOSTS = new Set(['d66ukmsdxccfj.cloudfront.net']);

// Route packs are the existing pre-generated players. Adaptive final feedback adds a
// response-specific Section 1 on top of a route pack, so it has its own cache version.
const ROUTE_PACK_DESIGN_VERSION = 3;
const ADAPTIVE_FEEDBACK_DESIGN_VERSION = 5;
const CLAUDE_FEEDBACK_DESIGN_VERSION = 16;
const OPENAI_FIVE_SECTION_DESIGN_VERSION = 22;
// The multi-agent comparison pipeline (Stage 1 diagnosis + Stage 2 four-agent fan-out) caches
// each provider/pattern combination separately, so it needs its own design version.
const MULTI_AGENT_DESIGN_VERSION = 30;
const DEFAULT_FEEDBACK_VERSION = 'openai-four-section';
const FEEDBACK_VERSIONS = new Set([
  'openai-four-section',
  'openai-five-section',
  'claude-five-section',
  'multi-agent',
]);

// Default models for the multi-agent pipeline, resolved per stage provider. Kept independent
// of the single-path FEEDBACK_LLM_MODEL so the comparison grid stays stable and explicit.
// The optional *_STAGE2_MODEL overrides let Stage 1 (diagnosis, thinking-heavy) run a strong
// model while Stage 2 (section rendering from an authoritative blueprint) runs a cheaper one.
const MULTIAGENT_OPENAI_MODEL = process.env.MULTIAGENT_OPENAI_MODEL || 'gpt-5.5';
const MULTIAGENT_ANTHROPIC_MODEL = process.env.MULTIAGENT_ANTHROPIC_MODEL || 'claude-opus-5';
const MULTIAGENT_OPENAI_STAGE2_MODEL =
  process.env.MULTIAGENT_OPENAI_STAGE2_MODEL || MULTIAGENT_OPENAI_MODEL;
const MULTIAGENT_ANTHROPIC_STAGE2_MODEL =
  process.env.MULTIAGENT_ANTHROPIC_STAGE2_MODEL || MULTIAGENT_ANTHROPIC_MODEL;

function multiAgentModelFor(provider) {
  return provider === 'anthropic' ? MULTIAGENT_ANTHROPIC_MODEL : MULTIAGENT_OPENAI_MODEL;
}

function multiAgentStage2ModelFor(provider) {
  return provider === 'anthropic' ? MULTIAGENT_ANTHROPIC_STAGE2_MODEL : MULTIAGENT_OPENAI_STAGE2_MODEL;
}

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

function cacheDirectoryFor(feedbackVersion) {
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

function configuredIncorrectFeedbackRuntime() {
  const feedbackModel = process.env.FEEDBACK_LLM_MODEL || '';
  const configuredProvider = String(process.env.FEEDBACK_LLM_PROVIDER || '').trim().toLowerCase();
  const provider = configuredProvider || (feedbackModel.startsWith('claude-') ? 'anthropic' : 'openai');
  const model = feedbackModel || (provider === 'anthropic'
    ? 'claude-opus-5'
    : (process.env.OPENAI_MODEL || ''));
  return { provider, model };
}

function feedbackRuntime(feedbackMode, feedbackVersion = DEFAULT_FEEDBACK_VERSION) {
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

function usesClaudeIncorrectFeedback() {
  return configuredIncorrectFeedbackRuntime().provider === 'anthropic';
}

function selectedOption(problem, selectedIndex) {
  if (problem?.type === 'free-response') return problem?.freeResponseOption;
  return problem?.options?.[selectedIndex];
}

function optionLetter(index) {
  return String.fromCharCode(65 + Number(index || 0));
}

export function feedbackOptionLabel(option, index) {
  const text = String(option?.label || '').trim();
  if (text) return text;
  const visualDescription = (option?.images || [])
    .map((image) => String(image?.alt || '').trim())
    .filter(Boolean)
    .join(' ');
  return `Option ${optionLetter(index)} — ${visualDescription || '[image-only answer choice]'}`;
}

function correctAnswer(problem) {
  if (problem?.type === 'free-response') {
    return problem?.freeResponseOption?.label || problem?.answer?.value || '';
  }
  return feedbackOptionLabel(problem?.options?.[problem?.correctIndex], problem?.correctIndex);
}

function studentResponseFor(problem, selectedIndex, studentResponse) {
  if (problem?.type === 'free-response') return studentResponse || '';
  return feedbackOptionLabel(selectedOption(problem, selectedIndex), selectedIndex);
}

function isCorrectResponse(problem, selectedIndex, studentResponse) {
  if (problem?.type !== 'free-response') {
    return selectedIndex === problem?.correctIndex;
  }

  const normalize = (value) => String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[−–—]/g, '-')
    .replace(/[$\\{}\s]/g, '');
  const normalized = normalize(studentResponse);
  const accepted = problem?.answer?.accepted
    || [problem?.answer?.value].filter((answer) => answer != null);
  return accepted.some((answer) => {
    const expected = normalize(answer);
    return normalized === expected || normalized.includes(expected);
  });
}

function optionLabels(problem) {
  return (problem?.options || []).map((option, index) => feedbackOptionLabel(option, index));
}

export function feedbackImageSources(problem) {
  const sources = [];
  for (const [index, image] of (problem?.questionImages || []).entries()) {
    if (!image?.src) continue;
    sources.push({
      field: index === 0 ? 'question' : `question:image:${index}`,
      label: `Question figure${image.alt ? ` — ${image.alt}` : ''}`,
      src: image.src,
    });
  }
  for (const [optionIndex, option] of (problem?.options || []).entries()) {
    for (const [imageIndex, image] of (option?.images || []).entries()) {
      if (!image?.src) continue;
      sources.push({
        field: imageIndex === 0 ? `option:${optionIndex}` : `option:${optionIndex}:image:${imageIndex}`,
        label: `Option ${optionLetter(optionIndex)} figure${image.alt ? ` — ${image.alt}` : ''}`,
        src: image.src,
      });
    }
  }
  return sources;
}

function allowedFeedbackImageHosts() {
  const configured = String(process.env.FEEDBACK_IMAGE_HOST_ALLOWLIST || '')
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
  return new Set([...DEFAULT_FEEDBACK_IMAGE_HOSTS, ...configured]);
}

function validateImageDataUrl(dataUrl) {
  const match = String(dataUrl).match(/^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=\r\n]+)$/);
  if (!match) throw new Error('Feedback images must be PNG, JPEG, WebP, or GIF data URLs.');
  const bytes = Buffer.from(match[2], 'base64');
  if (!bytes.length || bytes.length > MAX_FEEDBACK_IMAGE_BYTES) {
    throw new Error('Each feedback source image must be between 1 byte and 4 MB.');
  }
  return { dataUrl: `data:${match[1]};base64,${bytes.toString('base64')}`, byteLength: bytes.length };
}

async function sourceImageAsDataUrl(source) {
  if (String(source.src).startsWith('data:')) return validateImageDataUrl(source.src);
  let url;
  try {
    url = new URL(source.src);
  } catch {
    throw new Error(`Invalid feedback source image URL for ${source.label}.`);
  }
  if (url.protocol !== 'https:' || !allowedFeedbackImageHosts().has(url.hostname.toLowerCase())) {
    throw new Error(`Feedback source image host is not allowed: ${url.hostname || source.src}`);
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(url, { redirect: 'error', signal: controller.signal });
    if (!response.ok) throw new Error(`Image request returned HTTP ${response.status}.`);
    const mimeType = String(response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!FEEDBACK_IMAGE_MIME_TYPES.has(mimeType)) {
      throw new Error(`Unsupported image content type: ${mimeType || 'unknown'}.`);
    }
    const declaredLength = Number(response.headers.get('content-length') || 0);
    if (declaredLength > MAX_FEEDBACK_IMAGE_BYTES) throw new Error('Image is larger than 4 MB.');
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length || bytes.length > MAX_FEEDBACK_IMAGE_BYTES) {
      throw new Error('Image must be between 1 byte and 4 MB.');
    }
    return {
      dataUrl: `data:${mimeType};base64,${bytes.toString('base64')}`,
      byteLength: bytes.length,
    };
  } catch (error) {
    throw new Error(`Could not load ${source.label}: ${error.message}`);
  } finally {
    clearTimeout(timeout);
  }
}

export async function prepareFeedbackImages(problem) {
  const sources = feedbackImageSources(problem);
  if (!sources.length) return [];
  const encoded = await Promise.all(sources.map(async (source) => ({
    ...source,
    ...await sourceImageAsDataUrl(source),
  })));
  const totalBytes = encoded.reduce((sum, image) => sum + image.byteLength, 0);
  if (totalBytes > MAX_FEEDBACK_IMAGES_BYTES) {
    throw new Error('Feedback source images must total no more than 12 MB.');
  }
  return encoded.map(({ field, label, dataUrl }) => ({
    field,
    label,
    data_url: dataUrl,
  }));
}

async function writeFeedbackImagesManifest(problem) {
  const images = await prepareFeedbackImages(problem);
  if (!images.length) return null;
  const manifestPath = path.join(
    os.tmpdir(),
    `learnvia-feedback-images-${Date.now()}-${Math.random().toString(16).slice(2)}.json`,
  );
  await fs.writeFile(manifestPath, JSON.stringify(images));
  return manifestPath;
}

function normalizedStudentAnswer(problem, selectedIndex, studentResponse) {
  return String(studentResponseFor(problem, selectedIndex, studentResponse))
    .trim()
    .replace(/\s+/g, ' ');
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

function claudeFeedbackCacheKey(problem, selectedIndex, studentResponse, cacheRole) {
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

function finalFeedbackCacheKey(problem, selectedIndex, studentResponse, isAdaptiveOpenResponse, requestedVersion, variant) {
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

function acceptedFinalDesignVersions(problem, selectedIndex, studentResponse, requestedVersion) {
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

async function readCachedFeedback(cacheKey, {
  feedbackMode = null,
  designVersions = [ROUTE_PACK_DESIGN_VERSION],
  cacheDirectory = cacheDirectoryFor(DEFAULT_FEEDBACK_VERSION),
  includeSeed = true,
} = {}) {
  for (const directory of includeSeed ? [cacheDirectory, seedCacheDir] : [cacheDirectory]) {
    try {
      const raw = await fs.readFile(path.join(directory, `${cacheKey}.json`), 'utf8');
      const cached = JSON.parse(raw);
      if (
        cached?.format !== 'html'
        || typeof cached.html !== 'string'
        || (feedbackMode && cached.feedbackMode !== feedbackMode)
        || !designVersions.includes(cached.designVersion)
      ) continue;
      return { ...cached, source: 'feedback-cache', cached: true };
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        console.warn(`feedback cache read failed (${directory}):`, error.message);
      }
    }
  }
  return null;
}

async function writeCachedFeedback(cacheKey, feedback, cacheDirectory = cacheDirectoryFor(DEFAULT_FEEDBACK_VERSION)) {
  await fs.mkdir(cacheDirectory, { recursive: true });
  const cachePath = path.join(cacheDirectory, `${cacheKey}.json`);
  const tempPath = `${cachePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tempPath, JSON.stringify(feedback), 'utf8');
  await fs.rename(tempPath, cachePath);
  if (feedback?.format === 'html' && typeof feedback.html === 'string') {
    const htmlPath = path.join(cacheDirectory, `${cacheKey}.html`);
    const htmlTempPath = `${htmlPath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(htmlTempPath, feedback.html, 'utf8');
    await fs.rename(htmlTempPath, htmlPath);
  }
}

function runPython(args, env) {
  const pythonCommand = process.env.FEEDBACK_PYTHON || process.env.PYTHON || 'python';

  return new Promise((resolve, reject) => {
    const child = spawn(pythonCommand, args, {
      cwd: projectRoot,
      env: { ...process.env, ...env },
      windowsHide: true,
    });

    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', (err) => {
      reject(new Error(`Could not start Python feedback generator: ${err.message}`));
    });
    child.on('close', (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(stderr || stdout || `Python feedback generator exited with code ${code}`));
    });
  });
}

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

function feedbackModeFor(problem, selectedIndex, studentResponse, route) {
  if (route?.feedbackMode) return route.feedbackMode;
  if (route?.verdict) return route.verdict === 'correct' ? 'correct' : 'incorrect';
  return isCorrectResponse(problem, selectedIndex, studentResponse) ? 'correct' : 'incorrect';
}

async function generateBaseFeedback({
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

async function routePackFor({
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

async function generateAdaptiveOpenResponse({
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

async function generateLegacyFeedback({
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
