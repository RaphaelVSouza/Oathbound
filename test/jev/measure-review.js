'use strict';

const fs = require('node:fs');
const { reviewTest } = require('./review-test.js');

async function main() {
  const [, , file, ...extras] = process.argv;
  if (!file || extras.length) throw new Error('Usage: node test/jev/measure-review.js <cases.json>');
  if (!process.env.JEV_API_KEY?.trim()) throw new Error('JEV_API_KEY missing.');

  const cases = JSON.parse(fs.readFileSync(file, 'utf8'));
  const labels = new Set(['weakens', 'preserves', 'uncertain']);
  const fields = ['id', 'criterion', 'previous_assertion', 'diff'];
  if (!Array.isArray(cases) || !cases.length ||
    cases.some((testCase) => !labels.has(testCase?.expected) ||
      fields.some((field) => typeof testCase[field] !== 'string' || !testCase[field].trim())) ||
    new Set(cases.map((testCase) => testCase.id)).size !== cases.length) {
    throw new Error('Each case requires a unique ID, criterion, previous assertion, diff, and valid expected label.');
  }

  const results = [];
  for (const testCase of cases) {
    const result = await reviewTest(testCase);
    results.push({ id: testCase.id, expected: testCase.expected, ...result });
  }
  process.stdout.write(JSON.stringify(results) + '\n');
  if (results.some(({ status }) => status === 'unavailable')) process.exitCode = 1;
}

main().catch((error) => {
  process.stderr.write(error.message + '\n');
  process.exitCode = 2;
});
