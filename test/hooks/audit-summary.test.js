'use strict';
const assert = require('assert');
const path = require('path');
const { summarize, format } = require(path.join(__dirname, '..', '..', 'claude', 'hooks', 'audit-summary.js'));
const R = [
  { ts: '2026-11-01T10:00:00Z', agent: 'scout', agent_id: 'a1', session: 's1', tool: 'Read' },
  { ts: '2026-11-02T10:00:00Z', agent: 'scout', agent_id: 'a1', session: 's1', tool: 'Grep' },
  // Denied call: two lines (global hook call + guard denial).
  { ts: '2026-11-02T11:00:00Z', agent: 'assayer', agent_id: 'a2', session: 's1', tool: 'Bash' },
  { ts: '2026-11-02T11:00:00Z', agent: 'assayer', agent_id: 'a2', session: 's1', tool: 'Bash', blocked: true, reason: 'redirection' },
  { ts: '2026-12-01T10:00:00Z', agent: 'scout', agent_id: 'a3', session: 's2', tool: 'Read' },
  { ts: 'junk', agent: 'x', tool: 'Read' },
];
const r = summarize(R);
assert.deepStrictEqual(Object.keys(r).sort(), ['2026-11', '2026-12']);
assert.strictEqual(r['2026-11'].scout.calls, 2);
assert.strictEqual(r['2026-11'].scout.runs, 1);
assert.strictEqual(r['2026-11'].assayer.calls, 1, 'denial does not count as an extra call');
assert.strictEqual(r['2026-11'].assayer.tools.Bash, 1);
assert.strictEqual(r['2026-11'].assayer.blocks, 1);
assert.strictEqual(r['2026-11'].assayer.block_rate, 1);
assert.strictEqual(r['2026-11'].assayer.orphans, 0);
// Orphan denial (no call line) counts as a call; rate never exceeds 1; tool appears.
const O = summarize([
  { ts: '2026-11-03T10:00:00Z', agent: 'sentinel', agent_id: 'b1', tool: 'Bash', tool_use_id: 't1', blocked: true, reason: 'm' },
  { ts: '2026-11-03T10:00:01Z', agent: 'sentinel', agent_id: 'b1', tool: 'Read', tool_use_id: 't2', error: 'stdin_oversized' },
]);
assert.strictEqual(O['2026-11'].sentinel.orphans, 1);
assert.strictEqual(O['2026-11'].sentinel.calls, 2);
assert.strictEqual(O['2026-11'].sentinel.tools.Bash, 1);
assert.strictEqual(O['2026-11'].sentinel.block_rate, 0.5);
assert.strictEqual(O['2026-11'].sentinel.errors, 1);
assert.deepStrictEqual(Object.keys(summarize(R, '2026-12')), ['2026-12']);
// Records written before ADR-0034 are ignored instead of being counted under an unknown agent.
assert.deepStrictEqual(summarize([{ ts: '2026-11-03T10:00:00Z', agente: 'scout', ferramenta: 'Read', bloqueado: true }]), {});
assert.ok(format(r).includes('block x1: redirection'));
assert.strictEqual(format({}), 'no records\n');
console.log('ok audit-summary');
