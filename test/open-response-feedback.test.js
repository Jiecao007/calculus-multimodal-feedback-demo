import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const testCacheDir = await fs.mkdtemp(path.join(os.tmpdir(), 'learnvia-adaptive-feedback-test-'));
process.env.FEEDBACK_CACHE_DIR = testCacheDir;
delete process.env.OPENAI_API_KEY;

const {
  adaptiveFeedbackCacheKey,
  composeAdaptiveFeedbackHtml,
  feedbackImageSources,
  feedbackOptionLabel,
  handleVideoFeedback,
  legacyFeedbackCacheKey,
  multiAgentFeedbackCacheKey,
  needsVideoFeedbackGeneration,
  normalizeFeedbackVersion,
  normalizeMultiAgentVariant,
  shouldBypassFeedbackCache,
} = await import('../backend/api/video-feedback.js');
const { handleRetryFeedback } = await import('../backend/api/_handlers.js');
const {
  fallbackOpenResponseCategory,
  fallbackOpenResponseDiagnosis,
  fallbackTangentSlopeResponseCategory,
  hasPreGeneratedOpenResponseRoutes,
  preGeneratedOpenResponseRoutes,
  TANGENT_SLOPE_OPEN_RESPONSE_QUESTION_ID,
} = await import('../backend/api/open-response-categories.js');
const { default: questions } = await import('../frontend/src/data/demoQuestionSet.js');
const learningByDoingQuestions = JSON.parse(
  await fs.readFile(new URL('../frontend/src/data/learningByDoingQuestions.json', import.meta.url), 'utf8'),
);

after(async () => {
  await fs.rm(testCacheDir, { recursive: true, force: true });
});

test('fallback routing distinguishes common open-response misconceptions', () => {
  assert.equal(fallbackOpenResponseCategory('The limit is one.'), 'answer_is_one');
  assert.equal(fallbackOpenResponseCategory('It is infinity^infinity.'), 'other_indeterminate_form');
  assert.equal(fallbackOpenResponseCategory('I do not know'), 'unknown_or_irrelevant');
  assert.equal(
    fallbackOpenResponseCategory("I think it's 1^infinity, but I also think the limit is 1."),
    'correct_form_with_value_confusion',
  );
});

test('tangent-slope routing covers representative open responses', () => {
  const examples = new Map([
    ['I estimate 2. Using points (4,7) and (5,9) on the tangent line, (9-7)/(5-4)=2.', 'slope_correct_with_reason'],
    ['The answer is about 2.', 'slope_correct_value_only'],
    ['I should use rise over run with two tangent-line points, but I am stuck.', 'slope_method_incomplete'],
    ['I got 1/2 because I used run over rise.', 'slope_reciprocal'],
    ['The rate is 7 because the point is (4,7).', 'slope_coordinate_confusion'],
    ['I estimate -2 from the graph.', 'slope_other_numeric_or_wrong_line'],
    ["I don't know.", 'slope_unknown_or_irrelevant'],
  ]);
  for (const [response, expected] of examples) {
    assert.equal(fallbackTangentSlopeResponseCategory(response), expected, response);
  }
});

test('Learning-by-doing 1.2 uses seven pre-generated routes and bypasses generation limiting', async () => {
  const problem = {
    id: TANGENT_SLOPE_OPEN_RESPONSE_QUESTION_ID,
    type: 'free-response',
  };
  const routes = preGeneratedOpenResponseRoutes(problem);
  assert.equal(hasPreGeneratedOpenResponseRoutes(problem), true);
  assert.equal(routes.length, 7);
  assert.equal(new Set(routes.map((route) => route.cacheKey)).size, 7);
  assert.equal(await needsVideoFeedbackGeneration({
    problem,
    selectedIndex: 0,
    studentResponse: 'The answer is 2.',
    feedbackVersion: 'openai-four-section',
  }), false);
});

test('an MCQ converted from an open-response item uses its exact option cache', async () => {
  const problem = {
    id: TANGENT_SLOPE_OPEN_RESPONSE_QUESTION_ID,
    type: 'multiple-choice',
    options: [{ label: '2' }, { label: '1/2' }],
    correctIndex: 0,
  };
  assert.equal(hasPreGeneratedOpenResponseRoutes(problem), true);
  assert.equal(await needsVideoFeedbackGeneration({
    problem,
    selectedIndex: 1,
    feedbackVersion: 'openai-four-section',
  }), true);
});

test('image-only MCQ options keep distinct model text, image mappings, and cache keys', () => {
  const problem = learningByDoingQuestions.find((item) => item.learningStep === '2.2');
  assert.ok(problem);
  assert.match(feedbackOptionLabel(problem.options[0], 0), /^Option A —/);
  assert.match(feedbackOptionLabel(problem.options[1], 1), /^Option B —/);
  assert.match(feedbackOptionLabel(problem.options[2], 2), /^Option C —/);

  const sources = feedbackImageSources(problem);
  assert.deepEqual(sources.map((image) => image.field), [
    'question', 'option:0', 'option:1', 'option:2',
  ]);
  assert.equal(new Set([0, 1, 2].map((index) => (
    legacyFeedbackCacheKey(problem, index, '')
  ))).size, 3);
});

test('a tangent-slope response returns its pre-generated route without composing new HTML', async () => {
  const problem = {
    id: TANGENT_SLOPE_OPEN_RESPONSE_QUESTION_ID,
    uuid: TANGENT_SLOPE_OPEN_RESPONSE_QUESTION_ID,
    title: 'Learning-by-doing 1.2',
    type: 'free-response',
    topic: 'Derivatives',
    skill: 'Estimate instantaneous rate from a tangent-line slope.',
    question: 'Estimate the instantaneous rate at x=4 and explain using two tangent-line points.',
    answer: { value: '2', accepted: ['2'] },
    freeResponseOption: { label: '2' },
  };
  const route = preGeneratedOpenResponseRoutes(problem)
    .find((item) => item.category === 'slope_correct_with_reason');
  const html = '<!doctype html><title>pre-generated slope feedback</title>';
  await fs.writeFile(path.join(testCacheDir, `${route.cacheKey}.json`), JSON.stringify({
    designVersion: 3,
    feedbackMode: 'correct',
    feedbackVersion: 'openai-four-section',
    format: 'html',
    html,
  }));

  const result = await handleVideoFeedback({
    problem,
    selectedIndex: 0,
    studentResponse: 'I estimate 2. Using (4,7) and (5,9), the tangent slope is (9-7)/(5-4)=2.',
    feedbackVersion: 'openai-four-section',
  });
  assert.equal(result.cached, true);
  assert.equal(result.source, 'pre-generated-open-response-cache');
  assert.equal(result.responseCategory, 'slope_correct_with_reason');
  assert.equal(result.cacheRole, 'pre-generated-open-response-route');
  assert.equal(result.html, html);
  assert.ok(!result.html.includes('ADAPTIVE_SECTION_ONE'));
});

test('retry feedback never substitutes a canned local verdict when live generation is unavailable', async () => {
  const result = await handleRetryFeedback({
    prompt: 'Explain why x+2 is wrong here.',
    canonical_answer: 'x+2 does not approach zero as x approaches 2.',
    student_response: 'I do not know.',
    fallback_verdict: 'incorrect',
  });
  assert.equal(result.generated, false);
  assert.equal(result.verdict, 'incorrect');
  assert.equal(result.feedback, 'Live feedback is temporarily unavailable. Please try again.');
});

test('Claude retry feedback is generated from the exact live student submission', async () => {
  const originalFetch = globalThis.fetch;
  const previous = {
    provider: process.env.RETRY_FEEDBACK_PROVIDER,
    model: process.env.RETRY_FEEDBACK_MODEL,
    key: process.env.CLAUDE_API_KEY,
  };
  let requestBody;
  process.env.RETRY_FEEDBACK_PROVIDER = 'anthropic';
  process.env.RETRY_FEEDBACK_MODEL = 'claude-opus-5';
  process.env.CLAUDE_API_KEY = 'test-key';
  globalThis.fetch = async (_url, options) => {
    requestBody = JSON.parse(options.body);
    return {
      ok: true,
      json: async () => ({
        content: [{
          type: 'text',
          text: '{"verdict":"incorrect","feedback":"Not quite. You have not explained what x plus two measures yet."}',
        }],
      }),
    };
  };

  try {
    const result = await handleRetryFeedback({
      prompt: 'Explain why x+2 is wrong here.',
      question_context: 'Which expression belongs in the denominator?\nA. x+2\nB. x-2',
      original_response: 'I chose x+2 because I added the input.',
      canonical_answer: 'x+2 approaches 4 instead of 0.',
      student_response: 'I would change my choice, but I do not know why.',
      fallback_verdict: 'incorrect',
      feedback_stage: 'openai_section2_retry',
    });
    assert.equal(requestBody.model, 'claude-opus-5');
    assert.ok(requestBody.messages[0].content.includes('Which expression belongs in the denominator?'));
    assert.ok(requestBody.messages[0].content.includes('I chose x+2 because I added the input.'));
    assert.ok(requestBody.messages[0].content.includes('I would change my choice'));
    assert.equal(result.generated, true);
    assert.equal(result.verdict, 'incorrect');
    assert.equal(
      result.feedback,
      'Not quite. You have not explained what x plus two measures yet. Review the worked example next.',
    );
    assert.ok(result.feedback.split(/\s+/).length <= 28);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [name, value] of Object.entries(previous)) {
      const key = name === 'provider'
        ? 'RETRY_FEEDBACK_PROVIDER'
        : name === 'model'
          ? 'RETRY_FEEDBACK_MODEL'
          : 'CLAUDE_API_KEY';
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('adaptive cache keys include the exact normalized student response', () => {
  const problem = questions.find((question) => question.id === 'one-to-infinity-open-response');
  const first = adaptiveFeedbackCacheKey(problem, 0, 'The limit is one.');
  const repeated = adaptiveFeedbackCacheKey(problem, 0, '  The   limit is one.  ');
  const different = adaptiveFeedbackCacheKey(problem, 0, 'The form is infinity to infinity.');
  assert.equal(first, repeated);
  assert.notEqual(first, different);
});

test('feedback revisions invalidate stale MCQ cache entries without changing other keys', () => {
  const problem = learningByDoingQuestions.find((item) => item.learningStep === '2.1');
  const revised = legacyFeedbackCacheKey(problem, 1, '');
  const stale = legacyFeedbackCacheKey({ ...problem, feedbackRevision: undefined }, 1, '');
  assert.notEqual(revised, stale);

  const unchanged = learningByDoingQuestions.find((item) => item.learningStep === '2.2');
  assert.equal(
    legacyFeedbackCacheKey(unchanged, 0, ''),
    legacyFeedbackCacheKey({ ...unchanged, feedbackRevision: undefined }, 0, ''),
  );
});

test('OpenAI learning paths use distinct version identities and cache keys', () => {
  const problem = questions.find((question) => question.id === 'one-to-infinity-open-response');
  const response = 'The limit is one.';
  assert.equal(normalizeFeedbackVersion('openai-four-section'), 'openai-four-section');
  assert.equal(normalizeFeedbackVersion('openai-five-section'), 'openai-five-section');
  assert.notEqual(
    adaptiveFeedbackCacheKey(problem, 0, response, 'openai-four-section'),
    adaptiveFeedbackCacheKey(problem, 0, response, 'openai-five-section'),
  );
});

test('Version 2 preserves the Version 1 player and inserts one progressive correction gate', async () => {
  const template = await fs.readFile(
    new URL('../backend/feedback_generator/openai_five_section_template.html', import.meta.url),
    'utf8',
  );
  const claudeTemplate = await fs.readFile(
    new URL('../backend/feedback_generator/claude_feedback_template.html', import.meta.url),
    'utf8',
  );

  const versionOneTemplate = await fs.readFile(
    new URL('../backend/feedback_generator/feedback_template.html', import.meta.url),
    'utf8',
  );
  // The generator is the CLI entry plus its core/ modules; the source contracts below may
  // live in any of them, so assert against the concatenation.
  const generatorCoreDir = new URL('../backend/feedback_generator/core/', import.meta.url);
  const generatorCoreFiles = (await fs.readdir(generatorCoreDir))
    .filter((name) => name.endsWith('.py'))
    .sort();
  const generator = [
    await fs.readFile(
      new URL('../backend/feedback_generator/generate_feedback.py', import.meta.url),
      'utf8',
    ),
    ...(await Promise.all(generatorCoreFiles.map((name) => (
      fs.readFile(new URL(name, generatorCoreDir), 'utf8')
    )))),
  ].join('\n');
  const immediatePrompt = await fs.readFile(
    new URL('../backend/feedback_generator/openai_immediate_correction_prompt.txt', import.meta.url),
    'utf8',
  );

  assert.match(template, /OpenAI Version 2: the Version 1 player plus one immediate-correction checkpoint/);
  assert.doesNotMatch(template, /Claude five-section player/);
  assert.match(claudeTemplate, /Claude five-section player/);
  assert.match(template, /const IMMEDIATE_RETRY = \{\{IMMEDIATE_RETRY_JSON\}\}/);
  assert.match(template, /const QUESTION_CONTEXT = \{\{QUESTION_CONTEXT_JSON\}\}/);
  assert.match(template, /const ORIGINAL_RESPONSE = \{\{ORIGINAL_RESPONSE_JSON\}\}/);
  assert.match(template, /submitImmediateResponse/);
  assert.match(template, /feedback_stage: 'openai_section2_retry'/);
  assert.match(template, /setImmediateStatus\(result\.feedback, result\.verdict\)/);
  assert.match(template, /i >= 2 \? ' conditionally-hidden'/);
  assert.match(template, /dot\.classList\.remove\('conditionally-hidden'\)/);
  assert.match(versionOneTemplate, /\/\* ---- shared scene atoms ---- \*\//);
  assert.match(template, /\/\* ---- shared scene atoms ---- \*\//);
  assert.match(generator, /version_one = author_spec_openai\(/);
  assert.match(generator, /load_version_one_html_artifacts\(/);
  assert.match(generator, /author_openai_immediate_correction\(/);
  assert.match(generator, /remap_version_one_audio_for_version_two\(/);
  assert.match(generator, /--version-one-html/);
  assert.match(generator, /Try the problem again\./);
  assert.match(generator, /Give your revised answer and briefly explain what you changed/);
  assert.match(generator, /validate_immediate_correction_cue\(immediate, question\)/);
  assert.match(immediatePrompt, /do not repeat, paraphrase, re-ask, or recreate it/);
  assert.match(immediatePrompt, /a revised answer/);
  assert.match(immediatePrompt, /what they changed in their reasoning/);
  assert.match(generator, /_retry_question_context\(question, options\)/);
  assert.doesNotMatch(generator, /instructions=OPENAI_FIVE_SECTION_PROMPT/);
});

test('cache bypass is scoped by question id and therefore covers every option for that question', () => {
  const firstQuestion = questions[0];
  const secondQuestion = questions[1];
  const previous = process.env.FEEDBACK_BYPASS_CACHE_QUESTION_IDS;
  process.env.FEEDBACK_BYPASS_CACHE_QUESTION_IDS = firstQuestion.id;

  try {
    assert.equal(shouldBypassFeedbackCache(firstQuestion), true);
    assert.equal(shouldBypassFeedbackCache({ ...firstQuestion, selectedIndex: 0 }), true);
    assert.equal(shouldBypassFeedbackCache({ ...firstQuestion, selectedIndex: 3 }), true);
    assert.equal(shouldBypassFeedbackCache(secondQuestion), false);
  } finally {
    if (previous === undefined) delete process.env.FEEDBACK_BYPASS_CACHE_QUESTION_IDS;
    else process.env.FEEDBACK_BYPASS_CACHE_QUESTION_IDS = previous;
  }
});

test('Claude feedback cache keys are isolated by provider flow and model', () => {
  const problem = questions.find((question) => question.id === 'one-to-infinity-open-response');
  const response = 'The limit is one.';
  delete process.env.FEEDBACK_LLM_PROVIDER;
  delete process.env.FEEDBACK_LLM_MODEL;
  const openaiKey = adaptiveFeedbackCacheKey(problem, 0, response);

  process.env.FEEDBACK_LLM_PROVIDER = 'anthropic';
  process.env.FEEDBACK_LLM_MODEL = 'claude-opus-5';
  const opusKey = adaptiveFeedbackCacheKey(problem, 0, response);
  process.env.FEEDBACK_LLM_MODEL = 'claude-fable-5';
  const fableKey = adaptiveFeedbackCacheKey(problem, 0, response);

  assert.notEqual(openaiKey, opusKey);
  assert.notEqual(opusKey, fableKey);
  delete process.env.FEEDBACK_LLM_PROVIDER;
  delete process.env.FEEDBACK_LLM_MODEL;
});

test('adaptive composition safely injects exact response evidence and replaces only Section 1 narration', async () => {
  const problem = questions.find((question) => question.id === 'one-to-infinity-open-response');
  const route = JSON.parse(await fs.readFile(
    new URL('../backend/feedback_cache_seed/15e8fd5bf7abd30b3e20455e6ee3664f8b3d24171e00ba963a47833298326724.json', import.meta.url),
    'utf8',
  ));
  const response = 'I think the limit is 1 <script>alert("no")</script>.';
  const diagnosis = fallbackOpenResponseDiagnosis(problem, response);
  const html = composeAdaptiveFeedbackHtml(route.html, diagnosis);

  assert.match(html, /const ADAPTIVE_SECTION_ONE =/);
  assert.match(html, /STEPS\[0\]\.text = ADAPTIVE_SECTION_ONE\.section1Narration/);
  assert.match(html, /delete AUDIO\['0'\]/);
  assert.ok(html.includes('I think the limit is 1 \\u003cscript\\u003e'));
  assert.ok(!html.includes('I think the limit is 1 <script>alert'));
  assert.match(html, /const STEPS = \[\{"scene": "s1"/);
  assert.ok(!html.includes('adaptive-s1'));
  assert.ok(!html.includes('panel.insertBefore'));
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]);
  assert.ok(scripts.length > 0);
  scripts.forEach((script) => assert.doesNotThrow(() => new Function(script)));
});

test('first request saves an adaptive final feedback and the second request hits that cache', async () => {
  const problem = questions.find((question) => question.id === 'one-to-infinity-open-response');
  const studentResponse = 'The limit is one.';
  const payload = { problem, selectedIndex: 0, studentResponse };

  const generated = await handleVideoFeedback(payload);
  assert.equal(generated.cached, false);
  assert.equal(generated.designVersion, 5);
  assert.equal(generated.cacheRole, 'adaptive-final-feedback');
  assert.equal(generated.responseCategory, 'answer_is_one');
  assert.ok(generated.html.includes('The limit is one.'));

  const cacheKey = adaptiveFeedbackCacheKey(problem, 0, studentResponse);
  const saved = JSON.parse(await fs.readFile(path.join(testCacheDir, `${cacheKey}.json`), 'utf8'));
  assert.equal(saved.designVersion, 5);
  assert.equal(saved.cacheRole, 'adaptive-final-feedback');

  const cached = await handleVideoFeedback(payload);
  assert.equal(cached.cached, true);
  assert.equal(cached.source, 'feedback-cache');
  assert.equal(cached.html, generated.html);
});

test('an uncategorized free response can reuse its exact legacy seed as the base pack', async () => {
  const problem = questions.find((question) => question.id === 'limit-definition-derivative-q2-compute');
  const payload = { problem, selectedIndex: 0, studentResponse: '4' };

  const generated = await handleVideoFeedback(payload);
  assert.equal(generated.cached, false);
  assert.equal(generated.feedbackMode, 'correct');
  assert.equal(generated.responseCategory, 'other_uncategorized');
  assert.equal(generated.designVersion, 5);
  assert.ok(generated.html.includes('Response matches the target'));
});

test('a correct form plus a conflicting limit value receives the four-section misconception route', async () => {
  const problem = questions.find((question) => question.id === 'one-to-infinity-open-response');
  const studentResponse = "I think it's 1^infinity, but I also think the limit is 1; I am confused about that.";
  const generated = await handleVideoFeedback({ problem, selectedIndex: 0, studentResponse });

  assert.equal(generated.responseCategory, 'correct_form_with_value_confusion');
  assert.equal(generated.feedbackMode, 'incorrect');
  assert.equal(generated.designVersion, 5);
  assert.ok(generated.html.includes(studentResponse));
  assert.ok(generated.html.includes('You correctly identified the expression'));
  assert.match(generated.html, /const STEPS = \[\{"scene": "s1"[\s\S]*\{"scene": "s4"/);
});

test('multi-agent is a recognized feedback version', () => {
  assert.equal(normalizeFeedbackVersion('multi-agent'), 'multi-agent');
});

test('multi-agent variant descriptors normalize aliases, patterns, and Best-of-N count', () => {
  const claudeSingle = normalizeMultiAgentVariant({
    stage1Provider: 'claude', stage2Provider: 'chatgpt', pattern: 'single', stage1N: 4,
  });
  assert.equal(claudeSingle.stage1Provider, 'anthropic');
  assert.equal(claudeSingle.stage2Provider, 'openai');
  assert.equal(claudeSingle.pattern, 'single');
  // A single call never fans out, so its Best-of-N count is pinned to 1 for a stable key.
  assert.equal(claudeSingle.stage1N, 1);
  assert.equal(claudeSingle.stage1Model, 'claude-opus-5');
  assert.equal(claudeSingle.stage2Model, 'gpt-5.5');

  const bestOfN = normalizeMultiAgentVariant({ pattern: 'best-of-n', stage1N: 99 });
  assert.equal(bestOfN.pattern, 'best-of-n');
  assert.equal(bestOfN.stage1N, 5); // clamped to the [2, 5] range
  // Unknown providers default to ChatGPT/OpenAI.
  assert.equal(bestOfN.stage1Provider, 'openai');
  assert.equal(bestOfN.stage2Provider, 'openai');
});

test('multi-agent cache keys are isolated by every stage-config field', () => {
  const problem = questions.find((question) => question.id === 'one-to-infinity-open-response');
  const response = 'The limit is one.';
  const key = (variant) => multiAgentFeedbackCacheKey(problem, 0, response, variant);
  const base = { stage1Provider: 'anthropic', stage2Provider: 'openai', pattern: 'single' };

  // Identical variants (and Best-of-N count differences under a single call) collapse to one key.
  assert.equal(key(base), key({ ...base, stage1N: 5 }));
  // Each provider/pattern axis must fork the key so variants never overwrite each other.
  assert.notEqual(key(base), key({ ...base, stage1Provider: 'openai' }));
  assert.notEqual(key(base), key({ ...base, stage2Provider: 'anthropic' }));
  assert.notEqual(key(base), key({ ...base, pattern: 'best-of-n' }));
  // Under Best-of-N the generator count changes the output, so it must change the key.
  assert.notEqual(
    key({ ...base, pattern: 'best-of-n', stage1N: 2 }),
    key({ ...base, pattern: 'best-of-n', stage1N: 4 }),
  );
  // A multi-agent key must never collide with the other learning paths' keys.
  assert.notEqual(key(base), adaptiveFeedbackCacheKey(problem, 0, response));
});
