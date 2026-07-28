import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const CATEGORIZED_OPEN_RESPONSE_QUESTION_ID = 'one-to-infinity-open-response';

export const OPEN_RESPONSE_CATEGORIES = Object.freeze({
  correct_with_reason: Object.freeze({
    description: 'The response identifies 1^infinity and explains both base -> 1 and exponent -> infinity.',
    example: 'As x approaches infinity, the base approaches 1 and the exponent approaches infinity, so the expression has the indeterminate form 1^∞.',
    feedbackMode: 'correct',
    cacheKey: 'b86d1b429b1d98da968c9e9cd409222ea12d54818ec242623b78b0057ad7f479',
  }),
  correct_without_reason: Object.freeze({
    description: 'The response identifies 1^infinity but omits one or both required limiting behaviors.',
    example: 'The indeterminate form is 1^∞.',
    feedbackMode: 'correct',
    cacheKey: '98046cf1efec493bfcefc4cae823b60679b05752593eb67f89f6d4e81c66d86b',
  }),
  correct_form_with_value_confusion: Object.freeze({
    description: 'The response identifies 1^infinity but also claims or suspects that the limit itself is 1.',
    example: 'The form is 1^∞, but I also think the limit is 1.',
    feedbackMode: 'incorrect',
    // This misconception uses the same pre-generated Sections 2-4 as answer_is_one.
    // Its response-specific Section 1 preserves that the learner named the form correctly.
    cacheKey: '15e8fd5bf7abd30b3e20455e6ee3664f8b3d24171e00ba963a47833298326724',
  }),
  answer_is_one: Object.freeze({
    description: 'The response gives 1 as the form or limit instead of identifying the power form.',
    example: 'The limit is 1.',
    feedbackMode: 'incorrect',
    cacheKey: '15e8fd5bf7abd30b3e20455e6ee3664f8b3d24171e00ba963a47833298326724',
  }),
  other_indeterminate_form: Object.freeze({
    description: 'The response names another form such as infinity^infinity, 0^0, or infinity^0.',
    example: 'This is an ∞^∞ indeterminate form.',
    feedbackMode: 'incorrect',
    cacheKey: 'cb4b2edea3edc19392c114c0828b6c1953f3407bd05e741a5703a5502779a238',
  }),
  not_indeterminate: Object.freeze({
    description: 'The response explicitly says the expression is not an indeterminate form.',
    example: 'This is not an indeterminate form because the base approaches 1.',
    feedbackMode: 'incorrect',
    cacheKey: 'cb98b829a9f31e161c66308c13482d1b3c0bfd5aefebff944085805f91a3fe8c',
  }),
  unknown_or_irrelevant: Object.freeze({
    description: 'The response is blank, off-topic, incomprehensible, or says the student does not know.',
    example: "I don't know.",
    feedbackMode: 'incorrect',
    cacheKey: '8ca1988ec23f7326086ee3a941eaec0ada670e6c5daf50f92454a90004cbe7b2',
  }),
});

const CATEGORY_IDS = Object.freeze(Object.keys(OPEN_RESPONSE_CATEGORIES));
export const UNCATEGORIZED_OPEN_RESPONSE = 'other_uncategorized';
const CLASSIFICATION_TTL_MS = 10 * 60 * 1000;
const diagnosisCache = new Map();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const classifierPath = path.join(projectRoot, 'feedback_generator', 'classify_open_response.py');

function normalizedResponse(response) {
  return String(response || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function correctAnswer(problem) {
  return problem?.freeResponseOption?.label || problem?.answer?.value || '';
}

function routeDefinitions(problem) {
  if (problem?.id === CATEGORIZED_OPEN_RESPONSE_QUESTION_ID) {
    return [
      ...Object.entries(OPEN_RESPONSE_CATEGORIES).map(([id, route]) => ({
        id,
        description: route.description,
      })),
      {
        id: UNCATEGORIZED_OPEN_RESPONSE,
        description: 'A meaningful mathematical response not adequately represented by another route.',
      },
    ];
  }
  return [{
    id: UNCATEGORIZED_OPEN_RESPONSE,
    description: 'Use this route for the response; no question-specific misconception routes are configured.',
  }];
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
  const claimsLimitIsOne = /\b(limit|answer|it)\s+(is|equals|should\s+(just\s+)?(be|equal))\s+(just\s+)?(1|one)(?!\s*\^)/.test(text);
  if (correctForm) {
    if (claimsLimitIsOne) return 'correct_form_with_value_confusion';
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

function responseExcerpt(response) {
  return String(response || '').trim().replace(/\s+/g, ' ').slice(0, 180);
}

function locallyMatchesAcceptedAnswer(problem, response) {
  const normalized = String(response || '').trim().toLowerCase();
  if (!normalized) return false;
  const accepted = problem?.answer?.accepted
    || [problem?.answer?.value].filter((answer) => answer != null);
  return accepted.some((answer) => {
    const expected = String(answer).trim().toLowerCase();
    return normalized === expected || normalized.includes(expected);
  });
}

function categoryFallbackCopy(category) {
  const copy = {
    correct_with_reason: {
      verdict: 'correct', headline: 'Reasoning is complete',
      productive: 'You identified the power form and supported both component limits.',
      issue: '', bridge: 'A power form is classified from the base limit and exponent limit separately.',
    },
    correct_without_reason: {
      verdict: 'partial', headline: 'Add the limiting evidence',
      productive: 'You identified the intended power form.',
      issue: 'The explanation does not yet state both the base behavior and the exponent behavior.',
      bridge: 'A power form is justified by checking the base limit and exponent limit separately.',
    },
    correct_form_with_value_confusion: {
      verdict: 'partial', headline: 'Form versus final value',
      productive: 'You correctly identified the expression’s indeterminate form.',
      issue: 'The response then treats that form as evidence that the limit itself equals 1.',
      bridge: 'An indeterminate form describes the input pattern; it is not the evaluated limit value.',
    },
    answer_is_one: {
      verdict: 'incorrect', headline: 'Value versus form', productive: 'You noticed the role of the value 1.',
      issue: 'The response gives a possible value instead of classifying the expression’s limiting form.',
      bridge: 'Classify a power form from the base behavior and exponent behavior before evaluating the limit.',
    },
    other_indeterminate_form: {
      verdict: 'incorrect', headline: 'Check both components', productive: 'You recognized that a power-form classification is needed.',
      issue: 'The named form does not match the separate limiting behaviors of this base and exponent.',
      bridge: 'A power form is named only after checking the base and exponent limits independently.',
    },
    not_indeterminate: {
      verdict: 'incorrect', headline: 'One component is not enough', productive: 'You examined the behavior of the base.',
      issue: 'The conclusion uses the base alone and does not combine it with the exponent’s behavior.',
      bridge: 'Whether a variable power is indeterminate depends on the paired base and exponent limits.',
    },
    unknown_or_irrelevant: {
      verdict: 'incorrect', headline: 'Start with two limits', productive: '',
      issue: 'The response does not yet provide a mathematical claim that can be tested.',
      bridge: 'Begin by finding the limiting behavior of the base and exponent separately.',
    },
    [UNCATEGORIZED_OPEN_RESPONSE]: {
      verdict: 'incorrect', headline: 'Inspect the first mismatch', productive: '',
      issue: 'The response needs to be compared with the requested relationship and accepted answer.',
      bridge: 'Use the question’s defining condition to test the response before completing the solution.',
    },
  };
  return copy[category] || copy[UNCATEGORIZED_OPEN_RESPONSE];
}

export function fallbackOpenResponseDiagnosis(problem, response) {
  const category = problem?.id === CATEGORIZED_OPEN_RESPONSE_QUESTION_ID
    ? fallbackOpenResponseCategory(response)
    : UNCATEGORIZED_OPEN_RESPONSE;
  const fallback = { ...categoryFallbackCopy(category) };
  if (
    category === UNCATEGORIZED_OPEN_RESPONSE
    && locallyMatchesAcceptedAnswer(problem, response)
  ) {
    fallback.verdict = 'correct';
    fallback.headline = 'Response matches the target';
    fallback.productive = 'Your response matches an accepted form of the answer.';
    fallback.issue = '';
    fallback.bridge = 'The accepted form follows the relationship requested in the question.';
  }
  const quote = responseExcerpt(response);
  const quotedResponse = quote
    ? `Your response includes: “${quote}”${/[.!?]$/.test(quote) ? '' : '.'}`
    : 'Your response does not yet include a testable mathematical claim.';
  const narrationParts = [
    quotedResponse,
    fallback.productive,
    fallback.issue,
    fallback.bridge,
  ].filter(Boolean);
  return {
    category,
    verdict: fallback.verdict,
    evidenceQuote: quote,
    productivePart: fallback.productive,
    firstDecisiveIssue: fallback.issue,
    teachingBridge: fallback.bridge,
    section1Headline: fallback.headline,
    section1Narration: narrationParts.join(' '),
    confidence: 0,
    source: 'local-fallback',
  };
}

function exactEvidenceQuote(response, candidate) {
  const original = String(response || '');
  const requested = String(candidate || '').trim();
  if (requested) {
    const exactIndex = original.indexOf(requested);
    if (exactIndex >= 0) return original.slice(exactIndex, exactIndex + requested.length).slice(0, 180);
    const foldedIndex = original.toLowerCase().indexOf(requested.toLowerCase());
    if (foldedIndex >= 0) return original.slice(foldedIndex, foldedIndex + requested.length).slice(0, 180);
  }
  return responseExcerpt(response);
}

function normalizeDiagnosis(parsed, problem, response) {
  const fallback = fallbackOpenResponseDiagnosis(problem, response);
  const allowed = new Set(routeDefinitions(problem).map((route) => route.id));
  const category = allowed.has(parsed?.category) ? parsed.category : fallback.category;
  const verdict = ['correct', 'partial', 'incorrect'].includes(parsed?.verdict)
    ? parsed.verdict
    : fallback.verdict;
  const text = (key, fallbackValue, max = 600) => String(parsed?.[key] || fallbackValue || '').trim().slice(0, max);
  const confidence = Number(parsed?.confidence);
  return {
    category,
    verdict,
    evidenceQuote: exactEvidenceQuote(response, parsed?.evidence_quote),
    productivePart: text('productive_part', fallback.productivePart),
    firstDecisiveIssue: text('first_decisive_issue', fallback.firstDecisiveIssue),
    teachingBridge: text('teaching_bridge', fallback.teachingBridge),
    section1Headline: text('section1_headline', fallback.section1Headline, 100),
    section1Narration: text('section1_narration', fallback.section1Narration, 1200),
    confidence: Number.isFinite(confidence) ? Math.max(0, Math.min(1, confidence)) : 0,
    source: process.env.OPEN_RESPONSE_CLASSIFIER_MODEL || 'gpt-4.1-mini',
  };
}

async function diagnoseWithOpenAI(problem, response) {
  if (!process.env.OPENAI_API_KEY) return null;
  const pythonCommand = process.env.FEEDBACK_PYTHON || process.env.PYTHON || 'python';
  const timeoutMs = Number(process.env.OPEN_RESPONSE_CLASSIFIER_TIMEOUT_MS || 20000);
  const parsed = await new Promise((resolve, reject) => {
    const child = spawn(pythonCommand, [
      classifierPath,
      '--question', String(problem?.question || '').slice(0, 4000),
      '--answer', String(correctAnswer(problem)).slice(0, 1000),
      '--response', String(response || '').slice(0, 1200),
      '--knowledge-points', JSON.stringify([problem?.topic, problem?.skill].filter(Boolean)),
      '--allowed-routes', JSON.stringify(routeDefinitions(problem)),
    ], {
      cwd: projectRoot,
      env: process.env,
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('Open-response diagnosis timed out.'));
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
        reject(new Error(stderr || `Open-response diagnosis exited with code ${code}`));
        return;
      }
      try {
        resolve(JSON.parse(stdout));
      } catch {
        reject(new Error('Open-response diagnosis returned invalid JSON.'));
      }
    });
  });
  return normalizeDiagnosis(parsed, problem, response);
}

export async function diagnoseOpenResponse(problem, response) {
  const key = `${problem?.id || problem?.uuid || 'unknown'}\u0000${normalizedResponse(response)}`;
  const now = Date.now();
  const cached = diagnosisCache.get(key);
  if (cached && cached.expiresAt > now) return cached.promise;

  const promise = (async () => {
    try {
      const diagnosis = await diagnoseWithOpenAI(problem, response);
      if (diagnosis) return diagnosis;
    } catch (error) {
      console.warn('open-response diagnosis failed; using local fallback:', error.message);
    }
    return fallbackOpenResponseDiagnosis(problem, response);
  })();

  if (diagnosisCache.size >= 500) diagnosisCache.delete(diagnosisCache.keys().next().value);
  diagnosisCache.set(key, { promise, expiresAt: now + CLASSIFICATION_TTL_MS });
  return promise;
}

export async function classifyOpenResponse(response, problem = { id: CATEGORIZED_OPEN_RESPONSE_QUESTION_ID }) {
  const diagnosis = await diagnoseOpenResponse(problem, response);
  return { category: diagnosis.category, source: diagnosis.source };
}

export async function resolveCategorizedOpenResponseRoute(problem, studentResponse) {
  if (problem?.id !== CATEGORIZED_OPEN_RESPONSE_QUESTION_ID) return null;
  const diagnosis = await diagnoseOpenResponse(problem, studentResponse);
  const template = OPEN_RESPONSE_CATEGORIES[diagnosis.category];
  return template ? { ...diagnosis, ...template } : diagnosis;
}

export async function resolveOpenResponseRoute(problem, studentResponse) {
  if (problem?.type !== 'free-response') return null;
  const diagnosis = await diagnoseOpenResponse(problem, studentResponse);
  const template = problem?.id === CATEGORIZED_OPEN_RESPONSE_QUESTION_ID
    ? OPEN_RESPONSE_CATEGORIES[diagnosis.category]
    : null;
  return template ? { ...diagnosis, ...template } : diagnosis;
}
