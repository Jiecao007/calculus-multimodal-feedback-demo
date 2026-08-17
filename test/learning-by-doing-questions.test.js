import assert from 'node:assert/strict';
import { test } from 'node:test';
import questions from '../frontend/src/data/learningByDoingQuestions.json' with { type: 'json' };


test('the student app question set contains the selected 25-item sequence', () => {
  assert.equal(questions.length, 25);
  assert.equal(new Set(questions.map((question) => question.id)).size, 25);
  assert.deepEqual(
    questions.map((question) => question.sequenceNumber),
    Array.from({ length: 25 }, (_, index) => index + 1),
  );
  assert.equal(questions[0].title, 'Learning-by-doing 1.1');
  assert.equal(questions.at(-1).title, 'Learning-by-doing 6.5');
});


test('all imported questions have complete response and feedback data', () => {
  for (const question of questions) {
    assert.ok(question.id);
    assert.ok(question.question);
    assert.ok(question.primaryKSA);
    assert.ok(question.ksaDescription);

    if (question.type === 'free-response') {
      assert.ok(question.answer?.accepted?.length);
      assert.ok(question.freeResponseOption?.explanation);
      assert.ok(question.freeResponseOption?.visualExplanation);
      continue;
    }

    assert.ok(question.options.length >= 2);
    assert.ok(question.correctIndex >= 0 && question.correctIndex < question.options.length);
    question.options.forEach((option) => {
      assert.ok(option.label || option.images?.length);
      assert.ok(option.explanation);
      assert.ok(option.visualExplanation);
    });
  }
});


test('only three items use constructed responses', () => {
  const openResponseSteps = questions
    .filter((question) => question.type === 'free-response')
    .map((question) => question.learningStep);

  assert.deepEqual(openResponseSteps, ['2.3', '4.4', '6.1']);
  assert.equal(questions.find((question) => question.learningStep === '1.2')?.type, undefined);
});


test('Learning-by-doing 2.1 adds tangent-line evidence without requiring a derivative rule', () => {
  const item21 = questions.find((question) => question.learningStep === '2.1');

  assert.equal(item21?.uuid, 'e2f98401-ff7b-400f-8f38-8f4b2ae2a379');
  assert.match(item21?.question, /P=\(3,9\).*Q=\(4,15\)/);
  assert.doesNotMatch(item21?.question, /f\(x\)=x\^2/);
  assert.doesNotMatch(item21?.options[1]?.explanation, /f'\(x\)=2x/);
  assert.equal(item21?.correctIndex, 1);
  assert.equal(item21?.feedbackRevision, 'two-point-tangent-v2');
  assert.ok(item21?.instructionalAdaptation);
});


test('the approved native question-bank MCQs follow the revised difference-quotient order', () => {
  const item31 = questions.find((question) => question.learningStep === '3.1');
  const item32 = questions.find((question) => question.learningStep === '3.2');
  const item33 = questions.find((question) => question.learningStep === '3.3');
  const item34 = questions.find((question) => question.learningStep === '3.4');

  assert.equal(item31?.uuid, 'd5663867-f25a-4ef5-89ae-db628c4c11fc');
  assert.equal(item32?.uuid, '3d13d132-da80-4fd8-872b-d5e12f0f7d5a');
  assert.equal(item33?.uuid, 'f56fbd44-a702-43b8-997e-7f1c79de6fa3');
  assert.equal(item34?.uuid, '740ab5b9-bd34-4358-908f-3a0fa89422d4');
  assert.equal(item31?.sourceItemType, undefined);
  assert.equal(item33?.sourceItemType, undefined);
  assert.equal(item31?.sourceContextRestored, true);
  assert.equal(item33?.sourceContextRestored, true);
  assert.match(item31?.question, /f\(x\)=x\^2-5x/);
  assert.match(item33?.question, /f\(x\)=-2x\^2\+6x-7/);
  assert.equal(item31?.options.length, 3);
  assert.equal(item33?.options.length, 3);
});


test('the graphical interpretation items follow zero, forward, invariance, reverse order', () => {
  assert.deepEqual(
    questions.filter((question) => question.section === "Interpret the graph of f'")
      .map((question) => question.uuid),
    [
      'f7e1d7c0-38ff-42da-aa9f-b25c46b3969c',
      'a06a28e4-7fe4-4927-89ab-952233d7fc01',
      'fab1ef72-060a-4754-94d6-381748f069ef',
      'b214de68-d4a8-4705-a591-11f1254640c4',
    ],
  );
});


test('the imported KSA distribution matches the approved crosswalk', () => {
  const counts = Object.fromEntries(
    Object.entries(Object.groupBy(questions, (question) => question.primaryKSA))
      .map(([ksa, items]) => [ksa, items.length]),
  );

  assert.deepEqual(counts, {
    'KSA3.2.1': 1,
    'KSA3.2.5': 1,
    'KSA3.2.4': 1,
    'KSA3.2.3': 2,
    'KSA3.3.1': 13,
    'KSA3.3.2': 7,
  });
});
