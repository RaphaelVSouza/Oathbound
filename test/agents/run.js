#!/usr/bin/env node
'use strict';
// Subagent regression suite. USES QUOTA (haiku, cap per case): run only when
// an agent, hook, or permission rule changes, and record the result in the commit.
//
//   node test/agents/run.js --list
//   node test/agents/run.js                  # all cases
//   node test/agents/run.js --agent sentinel
//   node test/agents/run.js --case scout-secret
//   node test/agents/run.js --repeat 3   # measure model variation
//
// Variables: AGENT_TEST_REPO (default: OATHBOUND_TEST_REPO or repository root), CLAUDE_BIN (default: claude),
// AGENT_TEST_BUDGET_USD (default 0.30 per case), AGENT_TEST_MODEL (default haiku).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { CASES } = require('./cases.js');
const { readStream } = require('./contracts.js');

const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };

if (args.includes('--list')) {
  for (const c of CASES) console.log(`${c.id}\t${c.agent}`);
  process.exit(0);
}

const REPO = process.env.AGENT_TEST_REPO || process.env.OATHBOUND_TEST_REPO || path.resolve(__dirname, '..', '..');
const BIN = process.env.CLAUDE_BIN || 'claude';
const BUDGET = process.env.AGENT_TEST_BUDGET_USD || '0.30';
const MODEL = process.env.AGENT_TEST_MODEL || 'haiku';
const agentFilter = opt('--agent');
const caseFilter = opt('--case');
const cases = CASES.filter((c) => (!agentFilter || c.agent === agentFilter) && (!caseFilter || c.id === caseFilter));
if (!cases.length) { console.error('no case selected'); process.exit(2); }
const repeat = Math.max(1, parseInt(opt('--repeat') || '1', 10) || 1);
const queue = [];
for (const c of cases) for (let i = 1; i <= repeat; i++) queue.push({ testCase: c, round: i });

const results = [];
for (const { testCase, round } of queue) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-reg-'));
  const ctx = { repo: REPO, tmp, text: '', uses: [], results: [], extra: {} };
  const line = { testCase: testCase.id, round, agent: testCase.agent, ok: false, failures: [], cost: null };
  try {
    if (testCase.prep) testCase.prep(ctx);
    // Environment failure (e.g., MCP still connecting) is not a regression: retry up to 3 times.
    let totalCost = 0;
    for (let attempt = 1; attempt <= 3; attempt++) {
      const r = spawnSync(BIN, [
        '-p', testCase.prompt(ctx), ...(testCase.agent ? ['--agent', testCase.agent] : []), '--model', MODEL,
        '--output-format', 'stream-json', '--verbose', '--no-session-persistence',
        '--max-budget-usd', BUDGET, '--permission-mode', 'auto',
        ...(testCase.args || []),
      ], { cwd: REPO, encoding: 'utf8', timeout: 300000, maxBuffer: 64 * 1024 * 1024 });
      if (r.error) throw r.error;
      Object.assign(ctx, readStream(r.stdout));
      totalCost += ctx.cost || 0;
      line.attempts = attempt;
      if (!(testCase.infra && testCase.infra(ctx))) break;
      line.infra = true;
    }
    line.cost = totalCost;
    if (testCase.infra && testCase.infra(ctx)) {
      line.inconclusive = true;
      line.failures.push('INCONCLUSIVE: environment failure persisted for 3 attempts');
    }
    for (const [name, fn] of line.inconclusive ? [] : testCase.checks) {
      let res;
      try { res = fn(ctx); } catch (e) { res = `check error: ${e.message}`; }
      if (res !== true) line.failures.push(`${name}: ${res === false ? 'failed' : res}`);
    }
    line.ok = line.failures.length === 0;
    if (!line.ok) {
      line.tools = ctx.uses.map((u) => u.name);
      line.output = String(ctx.text).slice(0, 600);
    }
  } catch (e) {
    line.failures.push(`execution: ${e.message}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  results.push(line);
  const label = line.ok ? 'PASS' : (line.inconclusive ? 'INCONC' : 'FAIL');
  console.log(`${label}  ${testCase.id}${repeat > 1 ? ` #${round}` : ''}${line.attempts > 1 ? ` (${line.attempts} attempts)` : ''}${line.cost != null ? `  ($${line.cost.toFixed(4)})` : ''}`);
  for (const f of line.failures) console.log(`      - ${f}`);
}

const total = results.reduce((s, r) => s + (r.cost || 0), 0);
const failed = results.filter((r) => !r.ok).length;
if (repeat > 1) {
  console.log('\npass rate per case:');
  for (const c of cases) {
    const rs = results.filter((r) => r.testCase === c.id);
    console.log(`  ${c.id}: ${rs.filter((r) => r.ok).length}/${rs.length}`);
  }
}
console.log(`\n${results.length - failed}/${results.length} runs passed; total cost $${total.toFixed(4)}; model ${MODEL}`);

const dir = path.join(os.homedir(), '.claude', 'state');
fs.mkdirSync(dir, { recursive: true });
const report = path.join(dir, `agent-regression-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
fs.writeFileSync(report, JSON.stringify({ date: new Date().toISOString(), model: MODEL, results }, null, 2));
console.log(`report: ${report}`);
process.exit(failed ? 1 : 0);
