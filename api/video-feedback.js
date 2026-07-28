import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  resolveOpenResponseRoute,
  UNCATEGORIZED_OPEN_RESPONSE,
} from './open-response-categories.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const generatorPath = path.join(projectRoot, 'feedback_generator', 'generate_feedback.py');
const cacheDir = process.env.FEEDBACK_CACHE_DIR
  ? path.resolve(process.env.FEEDBACK_CACHE_DIR)
  : path.join(projectRoot, '.feedback-cache');
const seedCacheDir = path.join(projectRoot, 'feedback_cache_seed');
const inFlightGenerations = new Map();

// Route packs are the existing pre-generated players. Adaptive final feedback adds a
// response-specific Section 1 on top of a route pack, so it has its own cache version.
const ROUTE_PACK_DESIGN_VERSION = 3;
const ADAPTIVE_FEEDBACK_DESIGN_VERSION = 4;

function selectedOption(problem, selectedIndex) {
  if (problem?.type === 'free-response') return problem?.freeResponseOption;
  return problem?.options?.[selectedIndex];
}

function correctAnswer(problem) {
  if (problem?.type === 'free-response') {
    return problem?.freeResponseOption?.label || problem?.answer?.value || '';
  }
  return problem?.options?.[problem?.correctIndex]?.label || '';
}

function studentResponseFor(problem, selectedIndex, studentResponse) {
  if (problem?.type === 'free-response') return studentResponse || '';
  return selectedOption(problem, selectedIndex)?.label || '';
}

function isCorrectResponse(problem, selectedIndex, studentResponse) {
  if (problem?.type !== 'free-response') {
    return selectedIndex === problem?.correctIndex;
  }

  const normalized = String(studentResponse || '').trim().toLowerCase();
  const accepted = problem?.answer?.accepted
    || [problem?.answer?.value].filter((answer) => answer != null);
  return accepted.some((answer) => {
    const expected = String(answer).trim().toLowerCase();
    return normalized === expected || normalized.includes(expected);
  });
}

function optionLabels(problem) {
  return (problem?.options || []).map((option) => option.label).filter(Boolean);
}

function normalizedStudentAnswer(problem, selectedIndex, studentResponse) {
  return String(studentResponseFor(problem, selectedIndex, studentResponse))
    .trim()
    .replace(/\s+/g, ' ');
}

function legacyFeedbackCacheKey(problem, selectedIndex, studentResponse) {
  const questionId = String(problem?.id || problem?.uuid || '');
  if (!questionId) throw new Error('Feedback caching requires a problem id.');
  const studentAnswer = normalizedStudentAnswer(problem, selectedIndex, studentResponse);
  return createHash('sha256')
    .update(JSON.stringify({ questionId, studentAnswer }))
    .digest('hex');
}

export function adaptiveFeedbackCacheKey(problem, selectedIndex, studentResponse) {
  const questionId = String(problem?.id || problem?.uuid || '');
  if (!questionId) throw new Error('Feedback caching requires a problem id.');
  const studentAnswer = normalizedStudentAnswer(problem, selectedIndex, studentResponse);
  return createHash('sha256')
    .update(JSON.stringify({
      cacheRole: 'adaptive-open-response',
      designVersion: ADAPTIVE_FEEDBACK_DESIGN_VERSION,
      questionId,
      studentAnswer,
    }))
    .digest('hex');
}

async function readCachedFeedback(cacheKey, {
  feedbackMode = null,
  designVersions = [ROUTE_PACK_DESIGN_VERSION],
} = {}) {
  for (const directory of [cacheDir, seedCacheDir]) {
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

async function writeCachedFeedback(cacheKey, feedback) {
  await fs.mkdir(cacheDir, { recursive: true });
  const cachePath = path.join(cacheDir, `${cacheKey}.json`);
  const tempPath = `${cachePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tempPath, JSON.stringify(feedback), 'utf8');
  await fs.rename(tempPath, cachePath);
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

const ADAPTIVE_SECTION_ONE_CSS = `
  .adaptive-s1 { display:grid; gap:10px; padding:12px; border:1px solid #c7d2fe;
    border-radius:10px; background:#f8faff; }
  .adaptive-s1[hidden] { display:none; }
  .adaptive-s1__headline { font-size:1.08rem; font-weight:850; color:var(--c-text); }
  .adaptive-s1__quote { margin:0; padding:10px 12px; border-left:4px solid var(--c-warn);
    border-radius:8px; background:#fffbeb; color:#78350f; white-space:pre-wrap; overflow-wrap:anywhere; }
  .adaptive-s1__grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(190px,1fr)); gap:9px; }
  .adaptive-s1__item { padding:10px 11px; border:1px solid var(--c-border); border-radius:9px; background:#fff; }
  .adaptive-s1__item strong { display:block; margin-bottom:3px; color:var(--c-btn); font-size:.75rem;
    text-transform:uppercase; letter-spacing:.04em; }
  .adaptive-s1__item--issue { border-color:#fecaca; background:#fff7f7; }
  .adaptive-s1__item--issue strong { color:var(--c-bad); }
  .adaptive-s1__item--bridge { border-color:#c7d2fe; background:#f8faff; }
`;

function jsonForInlineScript(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Add a response-specific diagnosis to the cached route player. The route's original
 * Section 1 visualization remains on the stage, while its side panel and narration are
 * grounded in the real student's evidence. Sections 2-4 and their audio are untouched.
 */
export function composeAdaptiveFeedbackHtml(routeHtml, diagnosis) {
  if (!routeHtml || !diagnosis) return routeHtml;
  const scriptMarker = '/* ===== optional concept dialogs';
  if (!routeHtml.includes(scriptMarker) || !routeHtml.includes('</style>')) {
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
  const panel = document.querySelector('.panel');
  const narration = document.getElementById('narration');
  if (!scene || !panel || !STEPS.length) return;
  const tag = scene.querySelector('.scene-tag');
  if (tag) tag.textContent = '1 · Your response';
  const root = document.createElement('section');
  root.className = 'adaptive-s1';

  const headline = document.createElement('div');
  headline.className = 'adaptive-s1__headline';
  headline.textContent = ADAPTIVE_SECTION_ONE.section1Headline;
  root.appendChild(headline);

  if (ADAPTIVE_SECTION_ONE.evidenceQuote) {
    const quote = document.createElement('blockquote');
    quote.className = 'adaptive-s1__quote';
    quote.textContent = '“' + ADAPTIVE_SECTION_ONE.evidenceQuote + '”';
    root.appendChild(quote);
  }

  const grid = document.createElement('div');
  grid.className = 'adaptive-s1__grid';
  function addItem(label, value, className) {
    if (!value) return;
    const item = document.createElement('div');
    item.className = 'adaptive-s1__item ' + className;
    const heading = document.createElement('strong');
    heading.textContent = label;
    const body = document.createElement('span');
    body.textContent = value;
    item.append(heading, body);
    grid.appendChild(item);
  }
  addItem('What is working', ADAPTIVE_SECTION_ONE.productivePart, '');
  addItem('First issue to address', ADAPTIVE_SECTION_ONE.firstDecisiveIssue,
    'adaptive-s1__item--issue');
  addItem('Use this relationship', ADAPTIVE_SECTION_ONE.teachingBridge,
    'adaptive-s1__item--bridge');
  if (grid.children.length) root.appendChild(grid);
  panel.insertBefore(root, narration || panel.firstChild);

  const showRouteScene = showScene;
  showScene = function showAdaptiveScene(name) {
    root.hidden = name !== 's1';
    return showRouteScene(name);
  };

  STEPS[0].text = ADAPTIVE_SECTION_ONE.section1Narration;
  // Only Section 1 changed. Use browser TTS for its new narration; cached studio audio
  // remains available for every pre-generated later section.
  if (AUDIO && Object.prototype.hasOwnProperty.call(AUDIO, '0')) delete AUDIO['0'];
})();

`;

  return routeHtml
    .replace('</style>', `${ADAPTIVE_SECTION_ONE_CSS}\n</style>`)
    .replace(scriptMarker, `${bootstrap}${scriptMarker}`);
}

function feedbackModeFor(problem, selectedIndex, studentResponse, route) {
  if (route?.feedbackMode) return route.feedbackMode;
  if (route?.verdict) return route.verdict === 'correct' ? 'correct' : 'incorrect';
  return isCorrectResponse(problem, selectedIndex, studentResponse) ? 'correct' : 'incorrect';
}

async function generateBaseFeedback({ problem, selectedIndex, studentResponse, feedbackMode }) {
  if (!process.env.OPENAI_API_KEY) {
    throw new Error('Feedback generator requires OPENAI_API_KEY.');
  }

  const outputPath = path.join(
    os.tmpdir(),
    `learnvia-feedback-${Date.now()}-${Math.random().toString(16).slice(2)}.html`
  );

  const args = [
    generatorPath,
    '--question', problem.question || '',
    '--answer', correctAnswer(problem),
    '--response', studentResponseFor(problem, selectedIndex, studentResponse),
    '--type', problem.type === 'free-response' ? 'open' : 'mcq',
    '--out', outputPath,
    '--tts', process.env.FEEDBACK_TTS_PROVIDER || 'openai',
  ];

  const options = optionLabels(problem);
  if (options.length) args.push('--options', ...options);

  const knowledgePoints = [problem.topic, problem.skill].filter(Boolean);
  if (knowledgePoints.length) args.push('--knowledge-points', ...knowledgePoints);
  if (feedbackMode === 'correct') args.push('--correct-response');

  if (process.env.FEEDBACK_LLM_MODEL || process.env.OPENAI_MODEL) {
    args.push('--llm-model', process.env.FEEDBACK_LLM_MODEL || process.env.OPENAI_MODEL);
  }
  const feedbackBaseUrl = process.env.OPENAI_BASE_URL;
  if (feedbackBaseUrl) args.push('--llm-base-url', feedbackBaseUrl);

  try {
    await runPython(args, {
      TTS_PROVIDER: process.env.FEEDBACK_TTS_PROVIDER || 'openai',
      FEEDBACK_PIPELINE: 'monolithic',
    });
    return {
      source: 'colleague-python-generator',
      cached: false,
      designVersion: ROUTE_PACK_DESIGN_VERSION,
      feedbackMode,
      format: 'html',
      title: problem.title || 'Generated feedback',
      html: await fs.readFile(outputPath, 'utf8'),
    };
  } finally {
    await fs.unlink(outputPath).catch(() => {});
  }
}

async function routePackFor({ problem, selectedIndex, studentResponse, route, feedbackMode }) {
  if (!route?.cacheKey || !route?.example) {
    const exactCachedFeedback = await readCachedFeedback(
      legacyFeedbackCacheKey(problem, selectedIndex, studentResponse),
      {
        feedbackMode,
        designVersions: [ROUTE_PACK_DESIGN_VERSION],
      },
    );
    if (exactCachedFeedback) return exactCachedFeedback;
    return generateBaseFeedback({ problem, selectedIndex, studentResponse, feedbackMode });
  }

  const cachedRoute = await readCachedFeedback(route.cacheKey, {
    feedbackMode,
    designVersions: [ROUTE_PACK_DESIGN_VERSION],
  });
  if (cachedRoute) return cachedRoute;

  const generatedRoute = await generateBaseFeedback({
    problem,
    selectedIndex,
    studentResponse: route.example,
    feedbackMode,
  });
  await writeCachedFeedback(route.cacheKey, {
    ...generatedRoute,
    cacheRole: 'open-response-route-pack',
    responseCategory: route.category,
  });
  return generatedRoute;
}

async function generateAdaptiveOpenResponse({
  problem,
  selectedIndex,
  studentResponse,
  finalCacheKey,
}) {
  const route = await resolveOpenResponseRoute(problem, studentResponse);
  const feedbackMode = feedbackModeFor(problem, selectedIndex, studentResponse, route);
  const routePack = await routePackFor({
    problem,
    selectedIndex,
    studentResponse,
    route,
    feedbackMode,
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
  await writeCachedFeedback(finalCacheKey, feedback);
  return feedback;
}

async function generateLegacyFeedback({ problem, selectedIndex, studentResponse, cacheKey }) {
  const feedbackMode = isCorrectResponse(problem, selectedIndex, studentResponse)
    ? 'correct'
    : 'incorrect';
  const feedback = await generateBaseFeedback({ problem, selectedIndex, studentResponse, feedbackMode });
  await writeCachedFeedback(cacheKey, feedback);
  return feedback;
}

export async function handleVideoFeedback({ problem, selectedIndex, studentResponse }) {
  if (!problem || selectedIndex == null) {
    throw new Error('Missing problem or selectedIndex');
  }

  const isAdaptiveOpenResponse = problem.type === 'free-response';
  const cacheKey = isAdaptiveOpenResponse
    ? adaptiveFeedbackCacheKey(problem, selectedIndex, studentResponse)
    : legacyFeedbackCacheKey(problem, selectedIndex, studentResponse);
  const cached = await readCachedFeedback(cacheKey, {
    designVersions: [isAdaptiveOpenResponse
      ? ADAPTIVE_FEEDBACK_DESIGN_VERSION
      : ROUTE_PACK_DESIGN_VERSION],
  });
  if (cached) return cached;

  if (inFlightGenerations.has(cacheKey)) return inFlightGenerations.get(cacheKey);

  const generation = isAdaptiveOpenResponse
    ? generateAdaptiveOpenResponse({ problem, selectedIndex, studentResponse, finalCacheKey: cacheKey })
    : generateLegacyFeedback({ problem, selectedIndex, studentResponse, cacheKey });
  inFlightGenerations.set(cacheKey, generation);
  try {
    return await generation;
  } finally {
    inFlightGenerations.delete(cacheKey);
  }
}

export async function needsVideoFeedbackGeneration({ problem, selectedIndex, studentResponse } = {}) {
  if (!problem || selectedIndex == null) return false;
  const isAdaptiveOpenResponse = problem.type === 'free-response';
  const cacheKey = isAdaptiveOpenResponse
    ? adaptiveFeedbackCacheKey(problem, selectedIndex, studentResponse)
    : legacyFeedbackCacheKey(problem, selectedIndex, studentResponse);
  if (inFlightGenerations.has(cacheKey)) return false;
  return !(await readCachedFeedback(cacheKey, {
    designVersions: [isAdaptiveOpenResponse
      ? ADAPTIVE_FEEDBACK_DESIGN_VERSION
      : ROUTE_PACK_DESIGN_VERSION],
  }));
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
