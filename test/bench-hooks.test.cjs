'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');

test('hook benchmark rejects an unsuccessful warmup without publishing a sample', () => {
  const result = spawnSync(process.execPath, [
    path.join(root, 'tools/bench-hooks.cjs'), '--runs=1', `--bin=${process.execPath}`,
  ], { cwd: root, encoding: 'utf8', timeout: 60_000 });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /plugin-agent-guard failed during warmup \(exit 1\)/);
  assert.doesNotMatch(result.stdout, /^\| plugin-agent-guard/m);
});
