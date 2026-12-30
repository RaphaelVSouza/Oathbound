'use strict';
// Cost report test: fixtures in a temporary directory via COST_HOME.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const CLI = path.join(__dirname, 'cost.js');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cost-'));
const PROMPT = 'SECRET_PROMPT_XYZ';
const RESPONSE = 'SECRET_RESPONSE_ABC';
const CWD = 'C:\\private_user_folder';

const jl = (...ls) => ls.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n';
const asst = (id, model, usage, ts, extra = {}) => ({
  type: 'assistant', timestamp: ts, cwd: CWD, requestId: 'req_' + id, ...extra,
  message: { id, model, content: [{ type: 'text', text: RESPONSE }], usage },
});

const dirP = path.join(home, 'projects', 'projA');
const sessionId = 'aaaaaaaa-1111-2222-3333-444444444444';
fs.mkdirSync(path.join(dirP, sessionId, 'subagents'), { recursive: true });

fs.writeFileSync(path.join(dirP, sessionId + '.jsonl'), jl(
  { type: 'user', timestamp: '2026-10-05T10:00:00Z', cwd: CWD, message: { role: 'user', content: PROMPT } },
  // streamed m1: first occurrence partial, latest wins
  asst('m1', 'claude-sonnet-5-5', { input_tokens: 1, output_tokens: 5 }, '2026-10-05T10:00:01Z'),
  asst('m1', 'claude-sonnet-5-5', {
    input_tokens: 1000000, output_tokens: 100000, cache_read_input_tokens: 2000000,
    cache_creation_input_tokens: 700000,
    cache_creation: { ephemeral_5m_input_tokens: 500000, ephemeral_1h_input_tokens: 200000 },
  }, '2026-10-05T10:00:02Z'),
  // no cache_creation object: everything counts as 5m; invalid timestamp
  asst('m2', 'claude-sonnet-5-5', { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 400000 }, 'garbage'),
  '{ corrupt line',
  asst('m3', 'claude-foo-1', { input_tokens: 1000, output_tokens: 2000 }, '2026-10-06T00:00:00Z'),
  asst('m4', '<synthetic>', { input_tokens: 999, output_tokens: 999 }, '2026-10-06T00:00:00Z'),
  { type: 'assistant', timestamp: '2026-10-06T00:00:00Z', message: { id: 'm5', model: 'claude-sonnet-5-5', content: [] } },
  // subagent marked by isSidechain in the main file; 11K prompt, Haiku low tier
  asst('s2', 'claude-haiku-5-5', { input_tokens: 10000, output_tokens: 1000 }, '2026-10-07T00:00:00Z', { isSidechain: true }),
));

fs.writeFileSync(path.join(dirP, sessionId, 'subagents', 'agent-x.jsonl'), jl(
  // prompt 50000 + 40000 + 20000 = 110000 > 100K: high tier
  asst('s1', 'claude-haiku-5-5', {
    input_tokens: 50000, output_tokens: 10000, cache_read_input_tokens: 40000,
    cache_creation_input_tokens: 20000,
    cache_creation: { ephemeral_5m_input_tokens: 20000, ephemeral_1h_input_tokens: 0 },
  }, '2026-10-07T00:00:01Z', { isSidechain: true }),
));

function run(...args) {
  const r = spawnSync(process.execPath, [CLI, ...args], { env: { ...process.env, COST_HOME: home }, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  return r.stdout;
}
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

// Hand-calculated values (US$ per million tokens)
const m1 = 1e6 * 2 / 1e6 + 1e5 * 10 / 1e6 + 2e6 * 0.10 / 1e6 + 5e5 * 2.5 / 1e6 + 2e5 * 4 / 1e6; // 5.25
const m2 = 4e5 * 2.5 / 1e6; // 1.00
const s1 = 5e4 * 0.5 / 1e6 + 1e4 * 2.5 / 1e6 + 4e4 * 0.005 / 1e6 + 2e4 * 0.625 / 1e6; // 0.0627
const s2 = 1e4 * 0.1 / 1e6 + 1e3 * 0.5 / 1e6; // 0.0015
const hypothetical = (5e4 * 2 + 1e4 * 10 + 4e4 * 0.1 + 2e4 * 2.5 + 1e4 * 2 + 1e3 * 10) / 1e6; // subagents at Sonnet prices
near(m1, 5.25);

try {
  const j = JSON.parse(run('--json'));
  near(j.total.usd, m1 + m2 + s1 + s2);
  assert.strictEqual(j.total.messages, 4);
  assert.strictEqual(j.unreadable_lines, 1);

  const find = (month, model, source) => j.rows.find((l) => l.month === month && l.model === model && l.source === source);
  const p = find('2026-10', 'claude-sonnet-5-5', 'main');
  assert.strictEqual(p.messages, 1); // duplicate counted once
  assert.strictEqual(p.input, 1000000);
  assert.strictEqual(p.cache_write, 700000);
  near(p.usd, m1);
  near(find('no date', 'claude-sonnet-5-5', 'main').usd, m2);
  assert.ok(!j.rows.some((l) => /^\d{4}-\d{2}$/.test(l.month) === false && l.month !== 'no date'));

  const sub = find('2026-10', 'claude-haiku-5-5', 'subagent');
  assert.strictEqual(sub.messages, 2);
  near(sub.usd, s1 + s2);
  assert.strictEqual(j.haiku_high_tier.messages, 1);

  assert.deepStrictEqual(j.unpriced.map((s) => [s.model, s.messages, s.input, s.output]), [['claude-foo-1', 1, 1000, 2000]]);

  const c = j.subagent_counterfactual;
  assert.strictEqual(c.predominant_main_model, 'claude-sonnet-5-5');
  near(c.counterfactual_usd, hypothetical);
  near(c.difference_usd, hypothetical - (s1 + s2));

  const read = 2040000;
  const created = 700000 + 400000 + 20000;
  const fresh = 1000000 + 50000 + 10000;
  near(j.cache_hit_ratio, read / (read + created + fresh));
  near(j.breakdown_pct.cache_write, ((5e5 * 2.5 + 2e5 * 4 + 4e5 * 2.5 + 2e4 * 0.625) / 1e6 / j.total.usd) * 100);
  assert.strictEqual(j.sessions[0].session, 'aaaaaaaa');

  // month filter excludes "no date"
  const monthly = JSON.parse(run('2026-10', '--json'));
  near(monthly.total.usd, m1 + s1 + s2);
  // session filter
  assert.strictEqual(JSON.parse(run('--session', 'bbbb', '--json')).total.messages, 0);
  assert.strictEqual(JSON.parse(run('--session', 'aaaa', '--json')).total.messages, 4);

  // privacy: no prompt, response, or paths
  const txt = run();
  assert.ok(txt.includes('Unpriced') && txt.includes('WARNING') && txt.includes('Subagents priced at the predominant main model rate'));
  for (const output of [txt, JSON.stringify(j)]) {
    for (const forbidden of [PROMPT, RESPONSE, CWD, home, sessionId, 'req_']) {
      assert.ok(!output.includes(forbidden), `leaked: ${forbidden}`);
    }
  }
  console.log('ok: cost');
} finally {
  fs.rmSync(home, { recursive: true, force: true });
}
