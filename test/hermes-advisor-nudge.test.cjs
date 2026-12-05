'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const suite = path.join(__dirname, 'hermes', 'test_advisor_nudge.py');
const python = ['python3', 'python'].find(cmd => spawnSync(cmd, ['--version'], { encoding: 'utf8' }).status === 0);

test('Hermes advisor reminder hook passes its Python unit tests', { skip: !python && 'Python 3 not found' }, () => {
  const run = spawnSync(python, ['-B', suite], { encoding: 'utf8' });
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
});
