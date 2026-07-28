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
  handleVideoFeedback,
} = await import('../api/video-feedback.js');
const {
  fallbackOpenResponseCategory,
  fallbackOpenResponseDiagnosis,
} = await import('../api/open-response-categories.js');
const { default: questions } = await import('../src/data/demoQuestionSet.js');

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

test('adaptive cache keys include the exact normalized student response', () => {
  const problem = questions.find((question) => question.id === 'one-to-infinity-open-response');
  const first = adaptiveFeedbackCacheKey(problem, 0, 'The limit is one.');
  const repeated = adaptiveFeedbackCacheKey(problem, 0, '  The   limit is one.  ');
  const different = adaptiveFeedbackCacheKey(problem, 0, 'The form is infinity to infinity.');
  assert.equal(first, repeated);
  assert.notEqual(first, different);
});

test('adaptive composition safely injects exact response evidence and replaces only Section 1 narration', async () => {
  const problem = questions.find((question) => question.id === 'one-to-infinity-open-response');
  const route = JSON.parse(await fs.readFile(
    new URL('../feedback_cache_seed/15e8fd5bf7abd30b3e20455e6ee3664f8b3d24171e00ba963a47833298326724.json', import.meta.url),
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
