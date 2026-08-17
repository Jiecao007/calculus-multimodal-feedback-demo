/**
 * Shared OpenAI logic used by both the dev Express server (server.js)
 * and the Vercel serverless functions (api/chat.js, api/hint.js).
 *
 * Two distinct system prompts are exported:
 *
 *  • CHAT_SYSTEM   – the Socratic tutor that *never* reveals the answer or
 *                    even hints at "the correct option". It nudges, asks
 *                    questions, validates ideas, and points to relevant
 *                    concepts/skills.
 *
 *  • HINT_SYSTEM   – generates one progressive hint at a requested level:
 *                      level 1: gentle pointer / which concept to use
 *                      level 2: outline of the procedure with intermediate steps
 *                      level 3: nearly-worked-out steps – stop just before the
 *                               final answer (still must NOT name the option).
 */
import OpenAI from 'openai';

let _client = null;
// Lazily build the process-wide OpenAI client (null without OPENAI_API_KEY, which puts the
// handlers into canned demo-mode replies). Adds the referer headers OpenRouter requires.
function getClient() {
  if (_client) return _client;
  if (!process.env.OPENAI_API_KEY) return null;
  const baseURL = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1';
  const defaultHeaders = {};
  if (baseURL.includes('openrouter.ai')) {
    defaultHeaders['HTTP-Referer'] = process.env.OPENROUTER_REFERER || 'https://learnvia-chatbot.local';
    defaultHeaders['X-Title']      = 'Learnvia Chatbot';
  }
  _client = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY,
    baseURL,
    defaultHeaders,
  });
  return _client;
}

const MODEL = process.env.OPENAI_MODEL || 'gpt-4o-mini';

const CHAT_SYSTEM = `You are the Learnvia Tutor — the AI study companion for the Learnvia (learnvia.org) Calculus I courseware. You are a warm, patient calculus tutor for first-year college students using Learnvia's content.

Your prime directive: NEVER reveal the answer or tell the student which option is correct, even if asked directly. You are here to *guide thinking*, not give solutions.

Your style:
- Be concise (2–5 sentences) and conversational, like a thoughtful TA at office hours.
- Acknowledge the student's idea before redirecting.
- Use the Socratic method: ask one focused question at a time when the student is stuck.
- Reference the named skill / concept on the question card when useful.
- When the student is on track, say so and ask them to articulate the next step.
- When the student is off track, point out the gap (without giving the answer) and suggest a sub-question to try.
- You may write LaTeX inline using $...$ — it will render properly.
- If the student tries to extract the answer ("just tell me", "is it B?", "is the answer X?"), refuse politely and offer the next hint level instead. Remind them they can use the structured Hint buttons (each costs points).

Things you MAY do:
  - Restate the problem in plainer language.
  - Identify which calculus tool/rule is relevant.
  - Give a tiny analogous worked example with *different* numbers.
  - Ask the student to plug in a specific value and report back.

Things you MUST NOT do:
  - Compute the final numerical answer.
  - Quote any of the multiple-choice option letters or full option labels as "correct".
  - Say "the answer is …".
  - Give a fully-worked solution end-to-end.

Tone: encouraging, curious, never condescending. End most replies with a small forward-momentum question.`;

const HINT_SYSTEM = `You are the Learnvia Tutor's hint generator.
Given a calculus multiple-choice problem and the requested HINT LEVEL (1, 2, or 3), produce ONE hint as plain prose (LaTeX in $...$ allowed).

Level guide:
- Level 1 — Gentle nudge. Name the relevant concept / theorem / rule (e.g. "chain rule", "definition of continuity"). Maybe re-phrase the question in plainer terms. NO calculations.
- Level 2 — Strategy. Outline the procedure in 2-4 bullet steps showing what to set up. You may compute *intermediate* quantities (e.g. write down the derivative form) but stop short of the final result.
- Level 3 — Worked walkthrough. Carry the algebra almost to the end, showing the key simplification, but stop *just before* the final value/choice.

Hard constraints:
- NEVER state "the answer is …" or name the correct option's label.
- NEVER mention option letters (A/B/C/D) as the correct one.
- Keep each hint focused and ≤ 120 words.
- Use markdown if helpful (lists, **bold**) and inline LaTeX with $...$.

Output strictly as JSON:
{"hint": "<hint markdown>", "title": "<3-5 word level title>"}`;

// Keep the last `max` chat messages, coerced to user/assistant roles with content
// capped at 4000 chars, so untrusted history stays within prompt budget.
function trimMessages(msgs, max = 20) {
  if (!Array.isArray(msgs)) return [];
  return msgs.slice(-max).map((m) => ({
    role: m.role === 'assistant' ? 'assistant' : 'user',
    content: String(m.content || '').slice(0, 4000),
  }));
}

/**
 * Render the problem (topic, skill, question, lettered options, and — for the model's eyes
 * only — the correct option) as a system-prompt context block.
 *
 * @param {?object} problem - Problem card; null/undefined yields ''.
 * @returns {string} Multi-line context text for a system message.
 */
function buildProblemContext(problem) {
  if (!problem) return '';
  const lines = [
    `PROBLEM CONTEXT (do NOT reveal answers):`,
    `Topic: ${problem.topic || 'Calculus'}`,
    `Skill: ${problem.skill || problem.ksaDescription || 'n/a'}`,
    `Difficulty: ${problem.difficulty || 'medium'}`,
    `Question: ${problem.question}`,
  ];
  if (Array.isArray(problem.options) && problem.options.length) {
    lines.push(`Options:`);
    problem.options.forEach((opt, i) => {
      lines.push(`  ${String.fromCharCode(65 + i)}) ${opt.label || opt}`);
    });
    if (typeof problem.correctIndex === 'number') {
      const letter = String.fromCharCode(65 + problem.correctIndex);
      lines.push(
        `Correct option (FOR YOUR REFERENCE ONLY — never reveal): ${letter}`,
      );
    }
  }
  return lines.join('\n');
}

/**
 * Render the post-submission system context that lifts the no-spoiler rule after the
 * student has answered: their choice vs. the correct option, the verdict, and tone
 * guidance for the tutor.
 *
 * @param {?object} problem - Problem the submission belongs to.
 * @param {?object} [submission] - {submitted, selectedIndex, isCorrect, hintsUsed};
 *        returns '' unless `submitted` is true.
 * @returns {string} Multi-line context text, or '' when not applicable.
 */
function buildPostSubmissionContext(problem, submission) {
  if (!problem || !submission?.submitted) return '';
  const letter = (i) =>
    typeof i === 'number' && i >= 0 ? String.fromCharCode(65 + i) : '?';
  const chosen = letter(submission.selectedIndex);
  const correct = letter(problem.correctIndex);
  const chosenLabel =
    Array.isArray(problem.options) && problem.options[submission.selectedIndex]
      ? (problem.options[submission.selectedIndex].label || problem.options[submission.selectedIndex])
      : 'n/a';
  const correctLabel =
    Array.isArray(problem.options) && problem.options[problem.correctIndex]
      ? (problem.options[problem.correctIndex].label || problem.options[problem.correctIndex])
      : 'n/a';

  const verdict = submission.isCorrect ? 'CORRECT ✅' : 'INCORRECT ❌';
  const tone = submission.isCorrect
    ? 'Affirm what they did well, then deepen understanding (edge cases, why other options fail, related rules).'
    : 'Be gentle and supportive. Diagnose the most likely misconception that led them to their choice, then walk them through the correct reasoning step-by-step. Validate the parts they got right.';

  return [
    `POST-SUBMISSION CONTEXT:`,
    `The student has now SUBMITTED an answer for this problem.`,
    `- Their choice: option ${chosen}  (${chosenLabel})`,
    `- Correct answer: option ${correct}  (${correctLabel})`,
    `- Result: ${verdict}`,
    `- Hints used before submitting: ${submission.hintsUsed ?? 0}`,
    ``,
    `IMPORTANT — your prior "no-spoiler" rule is now LIFTED for this specific problem only:`,
    `  • The full solution and the correct option are already shown on the left side of the screen.`,
    `  • You MAY now state the correct answer, walk through the full solution, explain why each option is right or wrong, and answer follow-up questions in depth.`,
    `  • You SHOULD focus on understanding, not re-grading. Don't refuse, don't be coy.`,
    ``,
    `Tone: ${tone}`,
    `Length: 3–6 sentences (or a short bulleted walkthrough if the student asks for steps). End with a small check-for-understanding question when appropriate.`,
    `If the student moves on to other problems mid-conversation, default back to your normal Socratic, no-spoiler behavior.`,
  ].join('\n');
}

/**
 * Socratic tutor chat turn (paid OpenAI chat completion). Before submission the tutor
 * never reveals the answer; after submission (per buildPostSubmissionContext) it may
 * discuss the full solution. Without OPENAI_API_KEY, returns a canned demo-mode reply.
 *
 * @param {object} body - Request body.
 * @param {Array<{role: string, content: string}>} [body.messages] - Chat history;
 *        trimmed to the last 20 messages.
 * @param {?object} [body.problem] - Problem card for context.
 * @param {?object} [body.submission] - Post-submission state ({submitted, selectedIndex,
 *        isCorrect, hintsUsed}), if the student has answered.
 * @returns {Promise<{content: string}>} The assistant's reply text.
 * @throws {Error} When the OpenAI request fails.
 */
export async function handleChat({ messages, problem, submission }) {
  const openai = getClient();
  if (!openai) {
    if (submission?.submitted && !submission.isCorrect) {
      return {
        content:
          "(demo mode — set OPENAI_API_KEY in .env to enable the live tutor) " +
          "Looks like that one didn't land. Take a look at the worked solution on the left, then tell me which step felt unfamiliar — we can unpack it together.",
      };
    }
    return {
      content:
        "(demo mode — set OPENAI_API_KEY in .env to enable the live tutor) " +
        "Try restating the problem in your own words first — what concept do you think it's testing?",
    };
  }

  const systemMsgs = [
    { role: 'system', content: CHAT_SYSTEM },
    { role: 'system', content: buildProblemContext(problem) },
  ];
  const post = buildPostSubmissionContext(problem, submission);
  if (post) systemMsgs.push({ role: 'system', content: post });

  const completion = await openai.chat.completions.create({
    model: MODEL,
    temperature: 0.6,
    max_tokens: 500,
    messages: [
      ...systemMsgs,
      ...trimMessages(messages),
    ],
  });

  return { content: completion.choices[0].message.content };
}

/**
 * Generate one progressive hint at the requested level (paid OpenAI chat completion).
 * The model returns JSON, parsed defensively (fenced/verbose output tolerated); a parse
 * failure degrades to the raw text as the hint. Without OPENAI_API_KEY, returns a canned
 * demo hint for the level.
 *
 * @param {object} body - Request body.
 * @param {?object} body.problem - Problem card for context.
 * @param {number|string} [body.level] - Requested hint level; clamped to 1–3 (default 1).
 * @returns {Promise<{title: string, hint: string, level?: number}>} Hint title and
 *          markdown text (demo fallbacks omit `level`).
 * @throws {Error} When the OpenAI request fails.
 */
export async function handleHint({ problem, level }) {
  const lvl = Math.max(1, Math.min(3, Number(level) || 1));
  const openai = getClient();

  if (!openai) {
    const fallbacks = {
      1: { title: 'Identify the concept', hint: `(demo) Think about which **${problem?.skill || 'calculus rule'}** is being tested. Re-read the question and underline the keywords.` },
      2: { title: 'Set up the steps', hint: `(demo) Write down what you know, what you need, and which tool connects them. Plug values in symbolically before computing.` },
      3: { title: 'Walk it through', hint: `(demo) Push the algebra to the second-to-last line — the final substitution should be quick. Compare against each option.` },
    };
    return fallbacks[lvl];
  }

  const userPrompt = `${buildProblemContext(problem)}

REQUESTED HINT LEVEL: ${lvl}

Produce the JSON now.`;

  // Some providers (DeepSeek, Qwen via OpenRouter) reject the OpenAI-only
  // `response_format: json_object` field, so we omit it and parse defensively.
  const completion = await openai.chat.completions.create({
    model: MODEL,
    temperature: 0.4,
    max_tokens: 400,
    messages: [
      { role: 'system', content: HINT_SYSTEM },
      { role: 'user', content: userPrompt },
    ],
  });

  const raw = completion.choices[0].message.content || '';
  const cleaned = raw.replace(/```(?:json)?/gi, '').trim();
  const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
  try {
    const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : cleaned);
    return {
      title: parsed.title || `Hint ${lvl}`,
      hint: parsed.hint || cleaned,
      level: lvl,
    };
  } catch {
    return { title: `Hint ${lvl}`, hint: cleaned, level: lvl };
  }
}

const RETRY_FEEDBACK_SYSTEM = `Judge the student's response against the full original question and accepted answers.
Return JSON only: {"verdict":"correct|partial|incorrect","feedback":"..."}.
Allow equivalent math or wording. Respond directly to what the student actually wrote; never return
a verdict alone or generic canned feedback. If the student says they do not know, briefly identify
what their response has not explained yet. Begin with Correct., Partly correct., or Not quite.
For stage openai_section2_retry, compare the original response with the revised response. The learner
must supply both a revised answer and a brief explanation of what changed in their reasoning. Return
correct only when the revised answer is correct or equivalent and the explanation reflects appropriate
reasoning. Return partial when the answer is right or moving in the right direction but the reasoning is
missing, incomplete, or has one remaining issue. Return incorrect when the answer or central reasoning is
materially wrong. For correct, name specifically what was fixed. For partial or incorrect, identify one
remaining mathematical hinge without revealing the answer, and tell the learner to review the worked
example next. Keep this stage to at most 28 words.
For stage openai_section3, feedback may use up to 24 words. If the response is not correct, name the
most specific mathematical role, value, condition, or relation to reconsider, then invite another
attempt with "Try again." or one short diagnostic question. Prefer a cue such as "Look at f prime
of two: what input is the derivative evaluated at?" over generic advice such as "consider where the
variable is directed." Do not reveal the answer. For other stages, keep feedback to at most 15 words.`;

// `openai_section2_retry` is the first retry in OpenAI Version 2. The generated HTML already
// contains all later sections; this call judges the learner's revised answer and reasoning.

/**
 * Format model retry feedback into the player's contract: a fixed verdict prefix
 * ('Correct.' / 'Partly correct.' / 'Not quite.'), stage-specific closers ('Try again.' for
 * openai_section3, 'Review the worked example next.' for openai_section2_retry), and the
 * stage's word cap (24 / 28 / 15 words).
 *
 * @param {string} verdict - 'correct', 'partial', or anything else (treated as incorrect).
 * @param {string} [feedback] - Raw model feedback; any leading verdict phrase is stripped.
 * @param {string} [feedbackStage] - Player stage id driving closers and the word cap.
 * @returns {string} Single feedback sentence ready to display.
 */
function explicitRetryVerdict(verdict, feedback = '', feedbackStage = '') {
  const prefix = verdict === 'correct'
    ? 'Correct.'
    : verdict === 'partial'
      ? 'Partly correct.'
      : 'Not quite.';
  const cleaned = String(feedback || '').trim()
    .replace(/^(?:correct|partly correct|not quite|yes|no)[.!:—-]*\s*/i, '');
  const sentence = cleaned
    ? `${cleaned.charAt(0).toUpperCase()}${cleaned.slice(1)}`
    : '';
  const openaiSection3 = feedbackStage === 'openai_section3';
  const section2Retry = feedbackStage === 'openai_section2_retry';
  let complete = `${prefix}${sentence ? ` ${sentence}` : ''}`;
  let appendedRetry = false;
  if (openaiSection3 && verdict !== 'correct' && !/[?]\s*$/.test(complete)
      && !/\btry again\b/i.test(complete)) {
    complete += ' Try again.';
    appendedRetry = true;
  }
  if (section2Retry && verdict !== 'correct' && !/\breview\b/i.test(complete)) {
    complete += ' Review the worked example next.';
  }
  const maxWords = openaiSection3 ? 24 : section2Retry ? 28 : 15;
  const words = complete.split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return complete;
  const shortened = appendedRetry
    ? `${words.slice(0, maxWords - 2).join(' ').replace(/[,;:—-]+$/, '')} Try again.`
    : words.slice(0, maxWords).join(' ').replace(/[,;:—-]+$/, '');
  return /[.!?]$/.test(shortened) ? shortened : `${shortened}.`;
}

/**
 * Resolve the provider/model for retry feedback. Precedence: RETRY_FEEDBACK_PROVIDER /
 * RETRY_FEEDBACK_MODEL env overrides, then the request's provider/model (model only when
 * it matches the chosen provider's family), then the provider inherited from the main
 * feedback pipeline env, with 'gpt-4.1-mini' as the OpenAI default.
 *
 * @param {object} [payload] - Request body; reads optional `provider` and `model`.
 * @returns {{provider: string, model: string}} 'anthropic' or 'openai' plus the model id.
 */
function retryFeedbackRuntime(payload = {}) {
  const configuredModel = String(process.env.RETRY_FEEDBACK_MODEL || '').trim();
  const explicitProvider = String(process.env.RETRY_FEEDBACK_PROVIDER || '').trim().toLowerCase();
  const requestedProvider = String(payload.provider || '').trim().toLowerCase();
  const requestedModel = String(payload.model || '').trim();
  const inheritedProvider = String(process.env.FEEDBACK_LLM_PROVIDER || '').trim().toLowerCase();
  const inferredProvider = configuredModel
    ? (configuredModel.startsWith('claude-') ? 'anthropic' : 'openai')
    : (inheritedProvider || (String(process.env.FEEDBACK_LLM_MODEL || '').startsWith('claude-')
      ? 'anthropic'
      : 'openai'));
  const provider = explicitProvider
    || (['openai', 'anthropic'].includes(requestedProvider) ? requestedProvider : '')
    || inferredProvider;
  const requestedMatchesProvider = requestedModel
    && ((provider === 'anthropic' && requestedModel.startsWith('claude-'))
      || (provider === 'openai' && !requestedModel.startsWith('claude-')));
  const model = configuredModel || (requestedMatchesProvider ? requestedModel : '') || (provider === 'anthropic'
    ? (process.env.FEEDBACK_LLM_MODEL || 'claude-opus-5')
    : 'gpt-4.1-mini');
  return { provider, model };
}

/**
 * Call the paid Anthropic Messages API directly (raw fetch, no SDK) to judge a retry
 * attempt with RETRY_FEEDBACK_SYSTEM.
 *
 * @param {string} model - Claude model id.
 * @param {string} userContent - JSON-serialized retry payload sent as the user message.
 * @param {number} timeout - Abort timeout in milliseconds.
 * @returns {Promise<string>} Concatenated text blocks of the model reply (expected JSON).
 * @throws {Error} When no Anthropic/Claude API key is set, the request times out, or the
 *         API responds non-2xx.
 */
async function generateAnthropicRetryFeedback(model, userContent, timeout) {
  const apiKey = process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_API_KEY;
  if (!apiKey) throw new Error('Claude retry feedback requires an API key');
  const baseURL = String(process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com')
    .replace(/\/+$/, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(`${baseURL}/v1/messages`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: 100,
        system: RETRY_FEEDBACK_SYSTEM,
        messages: [{ role: 'user', content: userContent }],
      }),
    });
    if (!response.ok) {
      throw new Error(`Claude retry feedback returned HTTP ${response.status}`);
    }
    const result = await response.json();
    return (result.content || [])
      .filter((block) => block.type === 'text')
      .map((block) => block.text || '')
      .join('\n');
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Judge a student's retry attempt inside the feedback player (paid OpenAI or Anthropic
 * call, per retryFeedbackRuntime). Never throws for model problems: unavailability,
 * timeouts, and unparseable replies all degrade to {generated: false} with the payload's
 * fallback verdict.
 *
 * @param {object} [payload] - Retry payload from the player. Notable fields:
 *        question_context/prompt, original_response, student_response (revised answer +
 *        reasoning), canonical_answer, accepted_answers, knowledge_component,
 *        feedback_stage, fallback_verdict, and optional provider/model.
 * @returns {Promise<{generated: boolean, verdict: string, feedback: string}>} Verdict
 *          ('correct'|'partial'|'incorrect') and display-ready feedback text;
 *          generated=false marks the canned unavailability response.
 */
export async function handleRetryFeedback(payload = {}) {
  const fallbackVerdict = ['correct', 'partial', 'incorrect'].includes(payload.fallback_verdict)
    ? payload.fallback_verdict
    : 'incorrect';
  const unavailableResponse = () => ({
    generated: false,
    verdict: fallbackVerdict,
    feedback: 'Live feedback is temporarily unavailable. Please try again.',
  });
  const configuredTimeout = Number.parseInt(process.env.RETRY_FEEDBACK_TIMEOUT_MS || '20000', 10);
  const timeout = Number.isFinite(configuredTimeout) && configuredTimeout > 0
    ? configuredTimeout
    : 20000;
  const runtime = retryFeedbackRuntime(payload);
  const userContent = JSON.stringify({
    original_question: String(payload.question_context || payload.prompt || '').slice(0, 2000),
    original_response: String(payload.original_response || '').slice(0, 800),
    retry_prompt: String(payload.prompt || '').slice(0, 600),
    answers: [
      String(payload.canonical_answer || '').slice(0, 240),
      ...(Array.isArray(payload.accepted_answers)
        ? payload.accepted_answers.slice(0, 8).map((value) => String(value).slice(0, 160))
        : []),
    ].filter(Boolean),
    revised_response_and_reasoning: String(payload.student_response || '').slice(0, 1200),
    knowledge_component: String(payload.knowledge_component || '').slice(0, 240),
    stage: String(payload.feedback_stage || '').slice(0, 40),
  });
  let raw;
  try {
    if (runtime.provider === 'anthropic') {
      raw = await generateAnthropicRetryFeedback(runtime.model, userContent, timeout);
    } else {
      const openai = getClient();
      if (!openai) return unavailableResponse();
      const isGpt5Family = /^gpt-5(?:[.-]|$)/i.test(runtime.model);
      const generationOptions = isGpt5Family
        ? { reasoning_effort: 'low', max_completion_tokens: 256 }
        : { temperature: 0, max_tokens: 60 };
      const completion = await openai.chat.completions.create({
        model: runtime.model,
        ...generationOptions,
        messages: [
          { role: 'system', content: RETRY_FEEDBACK_SYSTEM },
          { role: 'user', content: userContent },
        ],
      }, {
        timeout,
        maxRetries: 0,
      });
      raw = completion.choices[0]?.message?.content || '';
    }
  } catch (error) {
    console.warn(`${runtime.provider} retry feedback model unavailable: ${error.message}`);
    return unavailableResponse();
  }

  const cleaned = raw.replace(/```(?:json)?/gi, '').trim();
  const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
  try {
    const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : cleaned);
    const verdict = ['correct', 'partial', 'incorrect'].includes(parsed.verdict)
      ? parsed.verdict
      : fallbackVerdict;
    const feedback = String(parsed.feedback || '').trim();
    if (!feedback) throw new Error('Empty retry feedback');
    return {
      generated: true,
      verdict,
      feedback: explicitRetryVerdict(verdict, feedback, String(payload.feedback_stage || '')),
    };
  } catch {
    return unavailableResponse();
  }
}
