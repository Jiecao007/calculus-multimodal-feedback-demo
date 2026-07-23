import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const CATEGORIZED_OPEN_RESPONSE_QUESTION_ID = 'one-to-infinity-open-response';

export const OPEN_RESPONSE_CATEGORIES = Object.freeze({
  correct_with_reason: Object.freeze({
    example: 'As x approaches infinity, the base approaches 1 and the exponent approaches infinity, so the expression has the indeterminate form 1^∞.',
    feedbackMode: 'correct',
    cacheKey: 'b86d1b429b1d98da968c9e9cd409222ea12d54818ec242623b78b0057ad7f479',
  }),
  correct_without_reason: Object.freeze({
    example: 'The indeterminate form is 1^∞.',
    feedbackMode: 'correct',
    cacheKey: '98046cf1efec493bfcefc4cae823b60679b05752593eb67f89f6d4e81c66d86b',
  }),
  answer_is_one: Object.freeze({
    example: 'The limit is 1.',
    feedbackMode: 'incorrect',
    cacheKey: '15e8fd5bf7abd30b3e20455e6ee3664f8b3d24171e00ba963a47833298326724',
  }),
  other_indeterminate_form: Object.freeze({
    example: 'This is an ∞^∞ indeterminate form.',
    feedbackMode: 'incorrect',
    cacheKey: 'cb4b2edea3edc19392c114c0828b6c1953f3407bd05e741a5703a5502779a238',
  }),
  not_indeterminate: Object.freeze({
    example: 'This is not an indeterminate form because the base approaches 1.',
    feedbackMode: 'incorrect',
    cacheKey: 'cb98b829a9f31e161c66308c13482d1b3c0bfd5aefebff944085805f91a3fe8c',
  }),
  unknown_or_irrelevant: Object.freeze({
    example: "I don't know.",
    feedbackMode: 'incorrect',
    cacheKey: '8ca1988ec23f7326086ee3a941eaec0ada670e6c5daf50f92454a90004cbe7b2',
  }),
});

const CATEGORY_IDS = Object.freeze(Object.keys(OPEN_RESPONSE_CATEGORIES));
export const UNCATEGORIZED_OPEN_RESPONSE = 'other_uncategorized';
const CLASSIFIER_CATEGORY_IDS = Object.freeze([
  ...CATEGORY_IDS,
  UNCATEGORIZED_OPEN_RESPONSE,
]);
const CLASSIFICATION_TTL_MS = 10 * 60 * 1000;
const classificationCache = new Map();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const classifierPath = path.join(projectRoot, 'feedback_generator', 'classify_open_response.py');

function normalizedResponse(response) {
  return String(response || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function fallbackOpenResponseCategory(response) {
  const text = normalizedResponse(response)
    .replace(/[−–—]/g, '-')
    .replace(/\\infty/g, '∞');
  if (!text || /^(i\s+don'?t\s+know|idk|not\s+sure|no\s+idea)\b/.test(text)) {
    return 'unknown_or_irrelevant';
  }
  if (/not\s+(an?\s+)?indeterminate|is\s+determinate|no\s+indeterminate/.test(text)) {
    return 'not_indeterminate';
  }

  const correctForm = /1\s*\^\s*(∞|infinity)|1[\s-]+(to|raised\s+to)[\s-]+(the[\s-]+)?(∞|infinity)/.test(text);
  if (correctForm) {
    const baseReason = /base[^.!;,]*(approach|tend|go|→)[^.!;,]*(1|one)|1\s*\+\s*5\s*\/\s*x[^.!;,]*(approach|tend|go|→)[^.!;,]*(1|one)/.test(text);
    const exponentReason = /(exponent|3\s*x)[^.!;,]*(approach|tend|grow|go|→)[^.!;,]*(∞|infinity|unbounded|without\s+bound)/.test(text);
    return baseReason && exponentReason ? 'correct_with_reason' : 'correct_without_reason';
  }
  if (/0\s*(\^|\s+to\s+)\s*0|∞\s*\^\s*∞|infinity\s*(\^|\s+to\s+)\s*infinity|∞\s*\^\s*0|infinity\s*(\^|\s+to\s+)\s*0/.test(text)) {
    return 'other_indeterminate_form';
  }
  if (
    /^(the\s+)?(limit|answer|form)?\s*(is|=|equals)?\s*(just\s+)?(1|one)\.?$/.test(text)
    || /\b(limit|answer|form|it)\s+(is|equals|should\s+(just\s+)?(be|equal))\s+(just\s+)?(1|one)\b/.test(text)
  ) {
    return 'answer_is_one';
  }
  const mathematicalSignal = /\b(limit|base|exponent|infinity|indeterminate|converge|diverge|approach|log|ln|power|form|expression)\b|[∞^]/.test(text);
  return mathematicalSignal ? UNCATEGORIZED_OPEN_RESPONSE : 'unknown_or_irrelevant';
}

async function classifyWithOpenAI(response) {
  if (!process.env.OPENAI_API_KEY) return null;
  const pythonCommand = process.env.FEEDBACK_PYTHON || process.env.PYTHON || 'python';
  const timeoutMs = Number(process.env.OPEN_RESPONSE_CLASSIFIER_TIMEOUT_MS || 20000);
  const parsed = await new Promise((resolve, reject) => {
    const child = spawn(pythonCommand, [
      classifierPath,
      '--response',
      String(response || '').slice(0, 1200),
    ], {
      cwd: projectRoot,
      env: process.env,
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('Classifier request timed out.'));
    }, timeoutMs + 1500);
    child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(stderr || `Classifier exited with code ${code}`));
        return;
      }
      try {
        resolve(JSON.parse(stdout));
      } catch {
        reject(new Error('Classifier returned invalid JSON.'));
      }
    });
  });
  return CLASSIFIER_CATEGORY_IDS.includes(parsed.category) ? parsed.category : null;
}

export async function classifyOpenResponse(response) {
  const key = normalizedResponse(response);
  const now = Date.now();
  const cached = classificationCache.get(key);
  if (cached && cached.expiresAt > now) return cached.promise;

  const promise = (async () => {
    try {
      const category = await classifyWithOpenAI(response);
      if (category) {
        return {
          category,
          source: process.env.OPEN_RESPONSE_CLASSIFIER_MODEL || 'gpt-4.1-mini',
        };
      }
    } catch (error) {
      console.warn('open-response classification failed; using local fallback:', error.message);
    }
    return { category: fallbackOpenResponseCategory(response), source: 'local-fallback' };
  })();

  if (classificationCache.size >= 500) classificationCache.delete(classificationCache.keys().next().value);
  classificationCache.set(key, { promise, expiresAt: now + CLASSIFICATION_TTL_MS });
  return promise;
}

export async function resolveCategorizedOpenResponseRoute(problem, studentResponse) {
  if (problem?.id !== CATEGORIZED_OPEN_RESPONSE_QUESTION_ID) return null;
  const classification = await classifyOpenResponse(studentResponse);
  const template = OPEN_RESPONSE_CATEGORIES[classification.category];
  return template ? { ...classification, ...template } : classification;
}
