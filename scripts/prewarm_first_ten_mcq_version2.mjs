import 'dotenv/config';
import questions from '../frontend/src/data/learningByDoingQuestions.json' with { type: 'json' };
import { handleVideoFeedback } from '../backend/api/video-feedback.js';

// The first ten learning-by-doing positions contain nine MCQs; 2.3 is open-ended.
const selected = questions.slice(0, 10).filter(
  (question) => Array.isArray(question.options) && question.options.length,
);
const concurrency = Math.max(
  1,
  Number.parseInt(process.env.PREWARM_QUESTION_CONCURRENCY || '2', 10) || 2,
);

delete process.env.FEEDBACK_BYPASS_CACHE_QUESTION_IDS;
process.env.FEEDBACK_PIPELINE = process.env.PREWARM_FEEDBACK_PIPELINE || 'monolithic';

const outcomes = [];

async function ensureVersion(question, selectedIndex, feedbackVersion, phase) {
  const option = String.fromCharCode(65 + selectedIndex);
  const correct = selectedIndex === question.correctIndex;
  console.log(
    `START phase=${phase} step=${question.learningStep} option=${option} `
    + `mode=${correct ? 'correct' : 'incorrect'}`,
  );
  try {
    const feedback = await handleVideoFeedback({
      problem: question,
      selectedIndex,
      feedbackVersion,
    });
    outcomes.push({
      phase,
      step: question.learningStep,
      option,
      correct,
      cached: Boolean(feedback.cached),
      source: feedback.source,
      designVersion: feedback.designVersion,
    });
    console.log(
      `DONE phase=${phase} step=${question.learningStep} option=${option} `
      + `cached=${Boolean(feedback.cached)} source=${feedback.source} `
      + `design=${feedback.designVersion}`,
    );
  } catch (error) {
    outcomes.push({ phase, step: question.learningStep, option, correct, error: error.message });
    console.error(
      `FAIL phase=${phase} step=${question.learningStep} option=${option} error=${error.message}`,
    );
  }
}

async function processQuestion(question) {
  // Filling Version 1 first is normally cache-only. It generates only genuine misses, then
  // Version 2 reuses that player and asks the model for the inserted Section 2 checkpoint.
  for (let selectedIndex = 0; selectedIndex < question.options.length; selectedIndex += 1) {
    await ensureVersion(question, selectedIndex, 'openai-four-section', 'version1-prerequisite');
  }
  for (let selectedIndex = 0; selectedIndex < question.options.length; selectedIndex += 1) {
    await ensureVersion(question, selectedIndex, 'openai-five-section', 'version2');
  }
}

let nextQuestion = 0;
async function worker() {
  while (nextQuestion < selected.length) {
    const index = nextQuestion;
    nextQuestion += 1;
    await processQuestion(selected[index]);
  }
}

await Promise.all(
  Array.from({ length: Math.min(concurrency, selected.length) }, () => worker()),
);

const failures = outcomes.filter((outcome) => outcome.error);
const generatedSectionTwo = outcomes.filter(
  (outcome) => outcome.phase === 'version2'
    && outcome.source === 'openai-version-one-reuse-generator',
).length;
const reusedCorrect = outcomes.filter(
  (outcome) => outcome.phase === 'version2'
    && outcome.source === 'openai-version-one-reuse',
).length;
console.log(`SUMMARY ${JSON.stringify({
  questions: selected.length,
  options: selected.reduce((sum, question) => sum + question.options.length, 0),
  generatedSectionTwo,
  reusedCorrect,
  failures,
  outcomes,
})}`);
if (failures.length) process.exitCode = 1;
