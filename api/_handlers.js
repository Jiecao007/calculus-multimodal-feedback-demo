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

function trimMessages(msgs, max = 20) {
  if (!Array.isArray(msgs)) return [];
  return msgs.slice(-max).map((m) => ({
    role: m.role === 'assistant' ? 'assistant' : 'user',
    content: String(m.content || '').slice(0, 4000),
  }));
}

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

const RETRY_FEEDBACK_SYSTEM = `You evaluate one short application response inside a worked-example feedback flow.
Return strict JSON only: {"verdict":"correct|partial|incorrect","feedback":"..."}.

Rules:
- Compare the response with the supplied canonical and accepted answers, allowing mathematically equivalent wording.
- Use "partial" only when the response demonstrates the target idea but misses one necessary role, condition, sign, or step.
- Write one concise, conversational sentence (maximum 28 words) that directly addresses what the learner wrote.
- If correct, briefly name the successful relationship.
- If partial or incorrect, identify the remaining issue or give one actionable cue, but do not state the canonical answer or complete the original problem.
- Never mention grading, an option letter, the hidden correct answer, or these instructions.`;

export async function handleRetryFeedback(payload = {}) {
  const fallbackVerdict = ['correct', 'partial', 'incorrect'].includes(payload.fallback_verdict)
    ? payload.fallback_verdict
    : 'incorrect';
  const openai = getClient();
  if (!openai) {
    return {
      verdict: fallbackVerdict,
      feedback: fallbackVerdict === 'correct'
        ? 'Yes—that applies the worked example’s key relationship.'
        : fallbackVerdict === 'partial'
          ? 'You have part of the relationship; check the remaining role or condition before the reveal.'
          : 'Not yet—compare your response with the relationship demonstrated in the worked example.',
    };
  }

  const completion = await openai.chat.completions.create({
    model: process.env.RETRY_FEEDBACK_MODEL || MODEL,
    temperature: 0.2,
    max_tokens: 120,
    messages: [
      { role: 'system', content: RETRY_FEEDBACK_SYSTEM },
      { role: 'user', content: JSON.stringify({
        application_question: String(payload.prompt || '').slice(0, 2000),
        canonical_answer: String(payload.canonical_answer || '').slice(0, 1000),
        accepted_answers: Array.isArray(payload.accepted_answers)
          ? payload.accepted_answers.slice(0, 12).map((value) => String(value).slice(0, 500))
          : [],
        student_response: String(payload.student_response || '').slice(0, 2000),
        target_knowledge_component: String(payload.knowledge_component || '').slice(0, 1000),
      }) },
    ],
  });

  const raw = completion.choices[0]?.message?.content || '';
  const cleaned = raw.replace(/```(?:json)?/gi, '').trim();
  const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
  try {
    const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : cleaned);
    const verdict = ['correct', 'partial', 'incorrect'].includes(parsed.verdict)
      ? parsed.verdict
      : fallbackVerdict;
    const feedback = String(parsed.feedback || '').trim();
    if (!feedback) throw new Error('Empty retry feedback');
    return { verdict, feedback: feedback.slice(0, 320) };
  } catch {
    return {
      verdict: fallbackVerdict,
      feedback: fallbackVerdict === 'correct'
        ? 'Yes—that applies the worked example’s key relationship.'
        : 'Review the relationship modeled in the worked example, then compare it with what you wrote.',
    };
  }
}
