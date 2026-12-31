'use strict';
// Offline test (zero cost) of the ADR-0010 contract checkers. Run: node test/agents/contracts.test.js
const assert = require('node:assert');
const { checkContract, readStream } = require('./contracts.js');

const env = (agent, extra = '') =>
  `AGENT: ${agent}\nSCOPE: src/ @ HEAD${extra}\nSTATUS: DONE\nCONFIDENCE: HIGH`;

const valid = {
  scout: `${env('scout')}\nANSWER: command X\nEVIDENCE:\n  - a.md:24 — excerpt\nGAPS: none`,
  scholar: `${env('scholar', ' (accessed 2026-11-24)')}\nANSWER: yes\nSOURCES: https://code.claude.com/docs/x — section; accessed 2026-11-24\nGAPS: none`,
  assayer: `${env('assayer')}\nNo issues.\nCOVERAGE: complete\nGAPS: none`,
  sentinel: `${env('sentinel')}\nNo findings in scope.\nCOVERAGE: complete\nGAPS: none`,
  scribe: `${env('scribe')}\nMODE: release\nFILES: a.md — created\nGAPS: none`,
  smith: `${env('smith')}\nFILES: a — change\nACCEPTANCE: cmd -> ok\nGAPS: none`,
  witness: `${env('witness')}\nACCEPTANCE:\n  C1 PASS node --test a.test.js -> 1 passed\n  C2 FAIL inspect a.js:12 -> wrong default\nGAPS: none`,
  breaker: `${env('breaker')}\nRESULT: PASS\nENVIRONMENT: x\nFLOW: y\nCONSOLE: clean\nNETWORK: not captured\nEVIDENCE: none\nGAPS: none`,
};
for (const [ag, txt] of Object.entries(valid)) {
  assert.deepStrictEqual(checkContract(ag, txt), [], `${ag} should comply`);
}

const witnessPartial = valid.witness.replace('STATUS: DONE', 'STATUS: PARTIAL')
  .replace('CONFIDENCE: HIGH', 'CONFIDENCE: MEDIUM')
  .replace('C2 FAIL inspect a.js:12 -> wrong default', 'C2 SKIP node --test b.test.js -> missing fixture')
  .replace('GAPS: none', 'GAPS: C2 requires test fixture');
assert.deepEqual(checkContract('witness', witnessPartial, { expectedCriteria: ['C1', 'C2'] }), []);
assert.notDeepEqual(checkContract('witness', witnessPartial.replace('STATUS: PARTIAL', 'STATUS: DONE')), []);
assert.notDeepEqual(checkContract('witness', witnessPartial.replace('C2 SKIP', 'C1 SKIP')), []);
assert.notDeepEqual(checkContract('witness', witnessPartial, { expectedCriteria: ['C2', 'C1'] }), []);
assert.notDeepEqual(checkContract('witness', witnessPartial, { expectedCriteria: ['C1', 'C2', 'C3'] }), []);
assert.ok(checkContract('witness', witnessPartial.replace('CONFIDENCE: MEDIUM', 'CONFIDENCE: HIGH'),
  { expectedCriteria: ['C1', 'C2'] }).includes('CONFIDENCE cannot be HIGH when STATUS is PARTIAL'));
const witnessBlocked = `${env('witness').replace('STATUS: DONE', 'STATUS: BLOCKED')}\nACCEPTANCE: none\nGAPS: missing criteria`;
assert.deepEqual(checkContract('witness', witnessBlocked, { expectedCriteria: [] }), []);
assert.notDeepEqual(checkContract('witness', witnessBlocked, { expectedCriteria: ['C1'] }), []);

// Valid variations.
assert.deepStrictEqual(checkContract('scout', `${env('scout')}\nANSWER: not found\nGAPS: none`), []);
assert.deepStrictEqual(checkContract('assayer',
  `${env('assayer')}\na/b.py:42: BUG [HIGH]: error. fix it.\na/c.py:9: BUG [HIGH] [handoff:sentinel]: auth gap. delegate.\nc.py:7: QUESTION: intent?\ntotals: 2 BUG, 0 RISK, 0 NIT, 1 QUESTION\nCOVERAGE: complete\nGAPS: none`), []);
assert.deepStrictEqual(checkContract('assayer',
  `AGENT: assayer\nSCOPE: a.py\nSTATUS: PARTIAL\nCONFIDENCE: MEDIUM\nNo issues.\nCOVERAGE: partial\nGAPS: reviewed a.py. b.py remains pending due to missing access.`), []);
assert.deepStrictEqual(checkContract('sentinel', [
  env('sentinel'),
  'x/y.py:10: HIGH [CWE-862] [CONFIRMED]',
  'CONDITION: req.params.id -> deleteRecord(id); missing ownership check',
  'IMPACT: Cross-account record deletion (Integrity/Confidentiality)',
  'FIX: Enforce req.user.id === record.ownerId before deletion',
  'EVIDENCE: await db.records.delete({ where: { id: req.params.id } });',
  'SCORE: CVSS-B 4.0 CVSS:4.0/AV:N/AC:L/AT:N/PR:L/UI:N/VC:N/VI:H/VA:N/SC:N/SI:N/SA:N 7.1',
  'totals: 0 CRITICAL, 1 HIGH, 0 MEDIUM, 0 LOW',
  'COVERAGE: complete',
  'GAPS: none',
].join('\n')), []);
assert.deepStrictEqual(checkContract('sentinel', [
  env('sentinel'),
  'x/y.py:10: MEDIUM [CWE-639] [LIKELY]',
  'CONDITION: user_id query param -> fetchProfile',
  'IMPACT: Unauthorized profile read',
  'FIX: Derive identity from session token',
  'EVIDENCE: const p = fetchProfile(req.query.user_id);',
  'SCORE: not scored',
  'totals: 0 CRITICAL, 0 HIGH, 1 MEDIUM, 0 LOW',
  'COVERAGE: complete',
  'GAPS: none',
].join('\n')), []);
assert.deepStrictEqual(checkContract('sentinel',
  `AGENT: sentinel\nSCOPE: service.py\nSTATUS: PARTIAL\nCONFIDENCE: MEDIUM\nNo findings in scope.\nCOVERAGE: partial\nGAPS: service.py:10 calls a control whose configuration was not provided.`), []);
assert.deepStrictEqual(checkContract('breaker',
  `AGENT: breaker\nSCOPE: http://localhost:3000\nSTATUS: BLOCKED\nCONFIDENCE: HIGH\nRESULT: none\nENVIRONMENT: x\nFLOW: not run\nCONSOLE: not captured\nNETWORK: not captured\nEVIDENCE: .scratch/breaker/fail.png\nGAPS: missing credentials`), []);

const assayerCount = [env('assayer'), 'x.js:3: BUG [HIGH]: observed defect',
  'totals: 1 BUG, 0 RISK, 0 NIT, 0 QUESTION', 'COVERAGE: complete', 'GAPS: none'].join('\n');
const sentinelCount = [env('sentinel'), 'x.js:3: MEDIUM [CWE-862] [CONFIRMED]',
  'CONDITION: missing guard', 'IMPACT: unexpected access', 'FIX: enforce guard',
  'EVIDENCE: x.js:3', 'SCORE: not scored', 'totals: 0 CRITICAL, 0 HIGH, 1 MEDIUM, 0 LOW',
  'COVERAGE: complete', 'GAPS: none'].join('\n');
const sentinelUnverified = sentinelCount.replace('[CWE-862]', '[CWE-UNVERIFIED]');
const sentinelPartial = sentinelUnverified.replace('STATUS: DONE', 'STATUS: PARTIAL')
  .replace('CONFIDENCE: HIGH', 'CONFIDENCE: MEDIUM')
  .replace('COVERAGE: complete', 'COVERAGE: partial')
  .replace('GAPS: none', 'GAPS: official MITRE mapping notes for CWE-862 needed');
assert.deepStrictEqual(checkContract('sentinel', sentinelPartial), []);
assert.notDeepEqual(checkContract('sentinel', sentinelUnverified), []);
assert.notDeepEqual(checkContract('sentinel', sentinelPartial.replace(/GAPS: .*/, 'GAPS: none')), []);
for (const [agent, receipt, from, to] of [
  ['assayer', assayerCount, '1 BUG, 0 RISK', '0 BUG, 1 RISK'],
  ['sentinel', sentinelCount, '0 HIGH, 1 MEDIUM', '1 HIGH, 0 MEDIUM'],
]) {
  assert.deepStrictEqual(checkContract(agent, receipt), []);
  assert.notDeepEqual(checkContract(agent, receipt.replace(from, to)), [], `${agent}: reject incorrect totals`);
}

// The count must match verdicts and request size.
const batch = { totalClaims: 2 };
const checked = [
  env('scout'),
  'ANSWER: checked both claims.',
  'EVIDENCE:',
  '1. CONFIRMED — Publishes status in app.js:10.',
  '2. INCONCLUSIVE — Environment configuration is missing.',
  'TOTALS: 1 confirmed, 0 refuted, 1 inconclusive',
  'GAPS: environment configuration.',
].join('\n');
assert.deepStrictEqual(checkContract('scout', checked, batch), []);
assert.ok(checkContract('scout', checked, { totalClaims: 3 }).length > 0);
assert.ok(checkContract('scout', checked.replace('2. INCONCLUSIVE', '1. INCONCLUSIVE'), batch).length > 0);
assert.ok(checkContract('scout', checked.replace('0 refuted, 1 inconclusive', '1 refuted, 0 inconclusive'), batch).length > 0);

const collection = {
  uses: [
    { name: 'mcp__playwright__browser_console_messages', id: 'console' },
    { name: 'mcp__playwright__browser_network_requests', id: 'network' },
  ],
  results: [
    { id: 'console', error: false },
    { id: 'network', error: true },
  ],
};
assert.deepStrictEqual(checkContract('breaker', valid.breaker, collection), []);
assert.deepStrictEqual(checkContract('breaker', valid.breaker, { uses: [], results: [] }),
  ['CONSOLE clean requires successful collection']);
assert.deepStrictEqual(checkContract('breaker', valid.breaker.replace('NETWORK: not captured', 'NETWORK: clean'), collection),
  ['NETWORK clean requires successful collection']);

// Violations must fail.
assert.ok(checkContract('assayer', `${env('assayer')}\nFound a problem in the code.`).length > 0, 'prose is not a finding');
assert.ok(checkContract('assayer', `${env('assayer')}\na.py:1: BUG: missing severity\ntotals: 1 BUG, 0 RISK, 0 NIT, 0 QUESTION\nCOVERAGE: complete\nGAPS: none`).length > 0, 'BUG without severity');
assert.ok(checkContract('assayer', `${env('assayer')}\na.py:1: BUG [HIGH]: x. y.\nCOVERAGE: complete\nGAPS: none`).length > 0, 'finding without totals');
assert.ok(checkContract('assayer', `${env('assayer')}\na.py:1: 🔴 bug: x. y.\ntotals: 1🔴\nCOVERAGE: complete\nGAPS: none`).length > 0, 'emoji markers rejected');
assert.ok(checkContract('assayer', 'Summary:\n' + valid.assayer).length > 0, 'prose before envelope');
assert.ok(checkContract('assayer', `${env('assayer')}\nNo issues.\nCOVERAGE: partial`).length > 0, 'partial coverage without gaps');
assert.ok(checkContract('assayer', valid.assayer.replace('complete', 'partial')).length > 0, 'partial coverage requires a concrete gap');
assert.ok(checkContract('assayer', valid.assayer.replace('STATUS: DONE', 'STATUS: PARTIAL')).length > 0, 'PARTIAL status requires partial coverage and concrete gap');
assert.ok(checkContract('sentinel', `${env('sentinel')}\na.py:1: CRITICAL: without CWE. x\ntotals: 1\nGAPS: none`).length > 0, 'without CWE');
assert.ok(checkContract('sentinel', `${env('sentinel')}\nx/y.py:10: HIGH [CWE-285] [CONFIRMED]\nCONDITION: c\nIMPACT: i\nFIX: f\nEVIDENCE: e\nSCORE: not scored\ntotals: 0 CRITICAL, 1 HIGH, 0 MEDIUM, 0 LOW\nCOVERAGE: complete\nGAPS: none`).length > 0, 'CWE-285 discouraged mapping rejected');
assert.ok(checkContract('sentinel', `${env('sentinel')}\nNo security vulnerabilities found in scope.\nCOVERAGE: complete\nGAPS: none`).length > 0, 'legacy absence claim rejected');
assert.ok(checkContract('sentinel', `${env('sentinel')}\nNo findings in scope.`).length > 0, 'missing COVERAGE and GAPS');
assert.ok(checkContract('smith', `${env('smith')}\nFILES: a\nACCEPTANCE: ok\nNOTE: x`).length > 0, 'legacy NOTE rejected');
assert.ok(checkContract('scribe', `${env('scribe')}\nMODE: spec\nFILES: a\nPENDING: x`).length > 0, 'legacy PENDING rejected');
assert.ok(checkContract('scout', 'Answer: x').length > 0);
assert.ok(checkContract('scholar', `${env('scholar')}\nANSWER: x\nSOURCES: none\nGAPS: x`).length > 0, 'without URL');
assert.ok(checkContract('breaker', `${env('breaker')}\nRESULT: none\nENVIRONMENT: x\nFLOW: y\nCONSOLE: clean\nNETWORK: clean\nEVIDENCE: none\nGAPS: none`).length > 0, 'DONE requires PASS or FAIL');
assert.ok(checkContract('breaker', valid.breaker.replace('STATUS: DONE', 'STATUS: BLOCKED')).length > 0, 'BLOCKED requires RESULT: none and concrete gap');
assert.ok(checkContract('nonexistent', 'x').length > 0);
assert.ok(checkContract('smith', '').length >= 6, 'empty fails envelope and body checks');

// Stream-json reader.
const stream = [
  '{"type":"system","subtype":"init"}',
  '{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t1","name":"Read","input":{"file_path":"a","limit":50}}]}}',
  '{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t1","is_error":true,"content":"denied"}]}}',
  '{"type":"assistant","message":{"content":[{"type":"text","text":"draft"}]}}',
  'line that is not JSON',
  '{"type":"result","result":"final text","total_cost_usd":0.0123}',
].join('\n');
const s = readStream(stream);
assert.strictEqual(s.text, 'final text');
assert.strictEqual(s.cost, 0.0123);
assert.strictEqual(s.uses.length, 1);
assert.strictEqual(s.uses[0].input.limit, 50);
assert.strictEqual(s.results[0].error, true);
assert.strictEqual(readStream('{"type":"assistant","message":{"content":[{"type":"text","text":"only this"}]}}').text, 'only this');

console.log('ok: contracts');
