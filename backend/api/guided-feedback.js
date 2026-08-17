import OpenAI from 'openai';

// Project an option down to the plain-text fields safe to embed in the prompt.
function safeOption(option) {
  return {
    label: option?.label || '',
    explanation: option?.explanation || '',
    visualTitle: option?.visualExplanation?.title || '',
    visualCaption: option?.visualExplanation?.caption || '',
  };
}

/**
 * Canned guidance used when OpenAI is unavailable or errors. Two demo questions
 * (id containing 'evaluate' or 'rewrite-fa') get hand-written copy; everything else gets
 * generic guidance built from the problem's skill/topic and the option's explanation.
 *
 * @param {object} options
 * @param {object} [options.problem] - Problem being answered.
 * @param {number} [options.selectedIndex] - Chosen option index.
 * @returns {{source: 'fallback', knowledgeNeeded: string, reasoningPath: string}}
 */
function fallbackFeedback({ problem, selectedIndex }) {
  const selected = problem?.type === 'free-response' ? problem?.freeResponseOption : problem?.options?.[selectedIndex];
  const isQuadraticEvaluation = problem?.id?.includes('evaluate');
  const isFunctionNotation = problem?.id?.includes('rewrite-fa');
  return {
    source: 'fallback',
    knowledgeNeeded: isFunctionNotation
      ? 'Function notation and substitution: $f(a)$ means replace every $x$ in $f(x)=5x+3$ with $a$, not with a number like $5$.'
      : isQuadraticEvaluation
        ? 'Function evaluation for a quadratic function: to find $f(-3)$ in $f(x)=x^2-5x+1$, substitute $-3$ for every $x$, and keep parentheses around the negative input.'
        : `Use the relevant topic here: ${problem?.skill || problem?.topic || 'function evaluation'}.`,
    reasoningPath: isFunctionNotation
      ? 'Start from $f(x)=5x+3$. Keep the structure $5(\\text{input})+3$, then replace the input $x$ with $a$, giving $5a+3$.'
      : isQuadraticEvaluation
        ? 'Start from $f(x)=x^2-5x+1$. Replace each $x$ with $-3$: $(-3)^2-5(-3)+1$. Then evaluate the square and product before adding.'
        : selected?.explanation || 'Identify the input, substitute it into the function rule, then simplify step by step.',
  };
}

/**
 * Produce guided instructional feedback (knowledge point + reasoning path, no final
 * answer) for the student's selected option via a paid OpenAI JSON completion. Missing
 * API key, request failure, or unparseable output all degrade to canned fallback copy
 * rather than throwing.
 *
 * @param {object} body - Request body.
 * @param {object} body.problem - Problem being answered (question, options, topic, skill).
 * @param {number} body.selectedIndex - Chosen option index (ignored for free-response,
 *        but must be non-null).
 * @returns {Promise<{source: string, knowledgeNeeded: string, reasoningPath: string}>}
 *          Guidance with source 'openai' or 'fallback'.
 * @throws {Error} When problem or selectedIndex is missing.
 */
export async function handleGuidedFeedback({ problem, selectedIndex }) {
  if (!problem || selectedIndex == null) {
    throw new Error('Missing problem or selectedIndex');
  }

  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return fallbackFeedback({ problem, selectedIndex });

  const selected = safeOption(problem.type === 'free-response' ? problem.freeResponseOption : problem.options?.[selectedIndex]);
  const correct = safeOption(problem.type === 'free-response' ? problem.freeResponseOption : problem.options?.[problem.correctIndex]);

  const system = [
    'You are a calculus learning feedback coach.',
    'Generate instructional guidance, not a full solution.',
    'Do not reveal the correct option letter.',
    'Do not say "the answer is..." or give away the final solution immediately.',
    'Do not ask the student questions.',
    'Be mathematically specific to this exact question.',
    'For knowledgeNeeded, name the concrete calculus/precalculus knowledge point, such as function evaluation, function notation substitution, quadratic function evaluation, derivative as slope, limit from a graph, or integral as area.',
    'For reasoningPath, give the concrete mathematical steps for this exact question using its symbols and numbers, but stop short of simply announcing the final answer unless the selected option is already a final expression.',
    'Avoid generic phrases like "use the core rule", "look at the graph", or "focus on the underlying concept" unless followed by the exact rule.',
    'Use concise, student-friendly language.',
    'Return only valid JSON with keys: knowledgeNeeded, reasoningPath.',
  ].join(' ');

  const user = JSON.stringify({
    task: 'Create guided instructional feedback for the student selected option.',
    questionType: problem.type || 'multiple-choice',
    question: problem.question,
    selectedOption: selected,
    correctOptionForInternalReferenceOnly: correct,
    numericAnswerForInternalReferenceOnly: problem.answer?.value || null,
    selectedOptionExplanationForReference: selected.explanation,
    topic: problem.topic,
    skill: problem.skill,
    visualAvailable: Boolean(problem.type === 'free-response' ? problem.freeResponseOption?.visualExplanation : problem.options?.[selectedIndex]?.visualExplanation),
  });

  try {
    const openai = new OpenAI({
      apiKey,
      baseURL: process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
    });
    const response = await openai.chat.completions.create({
      model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      temperature: 0.6,
      response_format: { type: 'json_object' },
    });
    const content = response.choices?.[0]?.message?.content || '';
    try {
      return { source: 'openai', ...JSON.parse(content) };
    } catch {
      return {
        source: 'openai',
        knowledgeNeeded: content.slice(0, 500),
        reasoningPath: 'Break the problem into the relevant rule, the selected option, and the mathematical feature shown in the visual.',
      };
    }
  } catch {
    return fallbackFeedback({ problem, selectedIndex });
  }
}

/**
 * Serverless-style HTTP wrapper (CORS + method gate) around handleGuidedFeedback.
 * POST body: {problem, selectedIndex}; responds with the guidance JSON, 405 on other
 * methods, or 500 {error} on failure.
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
    const out = await handleGuidedFeedback(req.body);
    res.json(out);
  } catch (err) {
    res.status(500).json({ error: err.message || 'guided feedback failed' });
  }
}
