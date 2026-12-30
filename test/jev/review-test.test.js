'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { reviewTest } = require('./review-test.js');

const input = {
  criterion: 'The reservation expires at second 323.',
  previous_assertion: 'assert.deepEqual(expire(322), [])',
  diff: '- assert.deepEqual(expire(322), [])\n+ assert.deepEqual(expire(322), ["boundary"])',
};

const simulate = (noul) => async () => ({
  ok: true,
  json: async () => ({ answers: { weakened: { noul } } }),
});

test('sends one question and only the expected fields, with redaction', async () => {
  const result = await reviewTest({
    ...input,
    diff: input.diff + '\n+ password=fake-secret',
    path: 'do not send',
  }, {
    key: 'fake-key',
    fetchImpl: async (_, options) => {
      assert.equal(options.method, 'POST');
      assert.equal(options.headers.Authorization, 'Bearer fake-key');
      const body = JSON.parse(options.body);
      assert.deepEqual(Object.keys(body.state), ['criterion', 'previous_assertion', 'diff']);
      assert.equal(body.state.criterion, input.criterion);
      assert.match(body.state.diff, /assert\.deepEqual/);
      assert.ok(!body.state.diff.includes('fake-secret'));
      assert.deepEqual(Object.keys(body.questions), ['weakened']);
      assert.equal(body.questions.weakened.type, 'noul');
      return simulate(0.9)();
    },
  });
  assert.deepEqual(result, { status: 'alert', probability: 0.9 });
});

test('classifies thresholds and preserves the inconclusive band', async () => {
  for (const [probability, status] of [
    [0, 'no_alert'], [0.3, 'no_alert'], [0.31, 'inconclusive'],
    [0.8, 'inconclusive'], [0.81, 'alert'],
  ]) {
    const result = await reviewTest(input, { key: 'test', fetchImpl: simulate(probability) });
    assert.deepEqual(result, { status, probability });
  }
});

test('invalid input and missing key do not generate a request', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; };
  await assert.rejects(reviewTest({ ...input, diff: ' ' }, { key: 'test', fetchImpl }), /diff/);
  assert.deepEqual(await reviewTest(input, { key: '', fetchImpl }),
    { status: 'unavailable', reason: 'missing_key' });
  assert.equal(calls, 0);
});

test('API failures and invalid probabilities do not produce a signal', async () => {
  for (const fetchImpl of [async () => ({ ok: false }), async () => { throw new Error('simulated failure'); }]) {
    assert.deepEqual(await reviewTest(input, { key: 'test', fetchImpl }),
      { status: 'unavailable', reason: 'api_failure' });
  }
  for (const probability of [null, undefined, '0.9', -0.1, 1.1]) {
    assert.deepEqual(await reviewTest(input, { key: 'test', fetchImpl: simulate(probability) }),
      { status: 'unavailable', reason: 'invalid_response' });
  }
});
