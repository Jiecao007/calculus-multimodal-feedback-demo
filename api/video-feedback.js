import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveCategorizedOpenResponseRoute } from './open-response-categories.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const generatorPath = path.join(projectRoot, 'feedback_generator', 'generate_feedback.py');
const cacheDir = process.env.FEEDBACK_CACHE_DIR
  ? path.resolve(process.env.FEEDBACK_CACHE_DIR)
  : path.join(projectRoot, '.feedback-cache');
const seedCacheDir = path.join(projectRoot, 'feedback_cache_seed');
const inFlightGenerations = new Map();
const FEEDBACK_DESIGN_VERSION = 3;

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

function feedbackCacheKey(problem, selectedIndex, studentResponse) {
  const questionId = String(problem?.id || problem?.uuid || '');
  if (!questionId) throw new Error('Feedback caching requires a problem id.');
  const studentAnswer = normalizedStudentAnswer(problem, selectedIndex, studentResponse);
  return createHash('sha256')
    .update(JSON.stringify({ questionId, studentAnswer }))
    .digest('hex');
}

async function readCachedFeedback(cacheKey, feedbackMode) {
  for (const directory of [cacheDir, seedCacheDir]) {
    try {
      const raw = await fs.readFile(path.join(directory, `${cacheKey}.json`), 'utf8');
      const cached = JSON.parse(raw);
      if (
        cached?.format !== 'html'
        || typeof cached.html !== 'string'
        || cached.feedbackMode !== feedbackMode
        || cached.designVersion !== FEEDBACK_DESIGN_VERSION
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

export async function handleVideoFeedback({ problem, selectedIndex, studentResponse }) {
  if (!problem || selectedIndex == null) {
    throw new Error('Missing problem or selectedIndex');
  }

  const categoryRoute = await resolveCategorizedOpenResponseRoute(problem, studentResponse);
  const cacheKey = categoryRoute?.cacheKey || feedbackCacheKey(problem, selectedIndex, studentResponse);
  const feedbackMode = categoryRoute?.feedbackMode || (isCorrectResponse(problem, selectedIndex, studentResponse)
    ? 'correct'
    : 'incorrect');
  const cached = await readCachedFeedback(cacheKey, feedbackMode);
  if (cached) {
    return categoryRoute
      ? { ...cached, responseCategory: categoryRoute.category }
      : cached;
  }

  if (inFlightGenerations.has(cacheKey)) {
    return inFlightGenerations.get(cacheKey);
  }

  const generation = generateAndCacheFeedback({
    problem,
    selectedIndex,
    studentResponse: categoryRoute?.example || studentResponse,
    cacheKey,
    feedbackMode,
  });
  inFlightGenerations.set(cacheKey, generation);

  try {
    const generated = await generation;
    return categoryRoute
      ? { ...generated, responseCategory: categoryRoute.category }
      : generated;
  } finally {
    inFlightGenerations.delete(cacheKey);
  }
}

export async function needsVideoFeedbackGeneration({ problem, selectedIndex, studentResponse } = {}) {
  if (!problem || selectedIndex == null) return false;

  const categoryRoute = await resolveCategorizedOpenResponseRoute(problem, studentResponse);
  const cacheKey = categoryRoute?.cacheKey || feedbackCacheKey(problem, selectedIndex, studentResponse);
  if (inFlightGenerations.has(cacheKey)) return false;

  const feedbackMode = categoryRoute?.feedbackMode || (isCorrectResponse(problem, selectedIndex, studentResponse)
    ? 'correct'
    : 'incorrect');
  return !(await readCachedFeedback(cacheKey, feedbackMode));
}

async function generateAndCacheFeedback({
  problem,
  selectedIndex,
  studentResponse,
  cacheKey,
  feedbackMode,
}) {

  if (!process.env.OPENAI_API_KEY) {
    throw new Error('Feedback generator requires OPENAI_API_KEY.');
  }

  const outputPath = path.join(
    os.tmpdir(),
    `learnvia-feedback-${Date.now()}-${Math.random().toString(16).slice(2)}.html`
  );

  const args = [
    generatorPath,
    '--question',
    problem.question || '',
    '--answer',
    correctAnswer(problem),
    '--response',
    studentResponseFor(problem, selectedIndex, studentResponse),
    '--type',
    problem.type === 'free-response' ? 'open' : 'mcq',
    '--out',
    outputPath,
    '--tts',
    process.env.FEEDBACK_TTS_PROVIDER || 'openai',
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
  if (feedbackBaseUrl) {
    args.push('--llm-base-url', feedbackBaseUrl);
  }

  try {
    await runPython(args, {
      TTS_PROVIDER: process.env.FEEDBACK_TTS_PROVIDER || 'openai',
      FEEDBACK_PIPELINE: 'monolithic',
    });

    const feedback = {
      source: 'colleague-python-generator',
      cached: false,
      designVersion: FEEDBACK_DESIGN_VERSION,
      feedbackMode,
      format: 'html',
      title: problem.title || 'Generated feedback',
      html: await fs.readFile(outputPath, 'utf8'),
    };
    await writeCachedFeedback(cacheKey, feedback);
    return feedback;
  } finally {
    await fs.unlink(outputPath).catch(() => {});
  }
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
