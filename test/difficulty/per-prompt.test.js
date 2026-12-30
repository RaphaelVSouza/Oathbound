'use strict';
// per-prompt.js test: temporary directory fixtures via COST_HOME; offline.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const pp = require('./per-prompt.js');

const CLI = path.join(__dirname, 'per-prompt.js');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'diff-'));
const SECRET_CMD = 'SECRET_COMMAND_QWE';
const P1 = 'Implement the billing function with SECRET_PROMPT_ONE please';
const P2 = 'that is wrong, redo it more carefully please';
const P3 = 'Now document the final result of the completed work';
const P4 = 'Do not include examples in this other project documentation';

const jl = (...ls) => ls.map((l) => JSON.stringify(l)).join('\n') + '\n';
const human = (txt, promptId) => ({ type: 'user', promptId, message: { role: 'user', content: txt } });
const toolResult = () => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: 'ok' }] } });
const asst = (id, blocks, usage, extra = {}) => ({
  type: 'assistant', requestId: 'r_' + id, ...extra,
  message: { id, model: 'claude-sonnet-5-5', content: blocks, usage },
});
const tokens = (i, o) => ({ input_tokens: i, output_tokens: o });
const tool = (id, name, input) => ({ type: 'tool_use', id, name, input });

const dirP = path.join(home, 'projects', 'projA');
const sessionId = 'aaaaaaaa-1111-2222-3333-444444444444';
fs.mkdirSync(path.join(dirP, sessionId, 'subagents'), { recursive: true });

// m1 repeats (streaming) with one block per line; final usage wins.
fs.writeFileSync(path.join(dirP, sessionId + '.jsonl'), jl(
  human(P1, 'pid-1'),
  asst('m1', [tool('t1', 'Edit', { file_path: 'C:/a.js' })], tokens(1, 1)),
  asst('m1', [tool('t2', 'Write', { file_path: 'C:/a.js' })], tokens(1000000, 100000)),
  toolResult(),
  asst('m2', [tool('t3', 'Bash', { command: `git push origin main # ${SECRET_CMD}` }), tool('t4', 'Edit', { file_path: 'C:/b.js' })], tokens(1000000, 0)),
  toolResult(),
  asst('m3', [tool('t5', 'Agent', { subagent_type: 'smith' })], tokens(0, 0)),
  human(P2, 'pid-2'),
  asst('m4', [tool('t6', 'Bash', { command: 'ls' })], tokens(0, 1000000)),
  human('/clear', 'pid-x'),
  human(P3, 'pid-3'),
  asst('m5', [{ type: 'text', text: 'done' }], tokens(0, 0)),
));
// The second transcript first message looks like a correction but does not belong to P3.
fs.writeFileSync(path.join(dirP, 'bbbbbbbb-1111-2222-3333-444444444444.jsonl'), jl(
  human(P4, 'pid-4'),
  asst('m6', [], tokens(1000000, 0)),
));
// Sidechain linked to P1 by the first file line promptId, with a duplicate message; another without a matching prompt.
fs.writeFileSync(path.join(dirP, sessionId, 'subagents', 'agent-a1.jsonl'), jl(
  { type: 'user', isSidechain: true, promptId: 'pid-1', message: { role: 'user', content: 'task' } },
  asst('s1', [], tokens(0, 1000000), { isSidechain: true }),
  asst('s1', [], tokens(0, 1000000), { isSidechain: true }),
));
fs.writeFileSync(path.join(dirP, sessionId, 'subagents', 'agent-a2.jsonl'), jl(
  { type: 'user', isSidechain: true, promptId: 'pid-orphan', message: { role: 'user', content: 'task' } },
  asst('s2', [], tokens(1000000, 0), { isSidechain: true }),
));

const r = spawnSync(process.execPath, [CLI], { env: { ...process.env, COST_HOME: home }, encoding: 'utf8' });
assert.strictEqual(r.status, 0, r.stderr);
const dir = path.join(home, 'state', 'difficulty');
const json = fs.readFileSync(path.join(dir, 'per-prompt.json'), 'utf8');
const regs = JSON.parse(json);
const csv = fs.readFileSync(path.join(dir, 'labels.csv'), 'utf8');

// Short /clear is excluded: P1, P2, P3, P4.
assert.strictEqual(regs.length, 4);
const [a, b, c, d] = regs;

// Dedup: m1 counts once (1M in = 2, 100K out = 1); m2 1M in = 2; m3 zero. Sonnet 5.5: 2 in / 10 out per M.
assert.strictEqual(a.assistant_messages, 3);
assert.strictEqual(a.tool_calls, 5);
assert.deepStrictEqual(a.tools, { Edit: 2, Write: 1, Bash: 1, Agent: 1 });
assert.strictEqual(a.edited_files, 2);
assert.strictEqual(a.subagent_calls, 1);
assert.deepStrictEqual(a.subagents_by_type, { smith: 1 });
assert.strictEqual(a.turns, 3);
assert.ok(Math.abs(a.main_cost_usd - 5) < 1e-9, String(a.main_cost_usd));
// Sidechain: s1 dedup = 10; orphan s2 is excluded.
assert.ok(Math.abs(a.subagent_cost_usd - 10) < 1e-9, String(a.subagent_cost_usd));
assert.ok(Math.abs(a.cost_usd - 15) < 1e-9);
assert.strictEqual(a.subagent_cost_included, true);
assert.strictEqual(a.next_correction, true);
assert.ok(Math.abs(b.cost_usd - 10) < 1e-9);
assert.strictEqual(b.irreversible, false);
assert.strictEqual(b.next_correction, false);
assert.strictEqual(c.cost_usd, 0);
assert.strictEqual(c.next_correction, false);
assert.strictEqual(d.next_correction, false);

// irreversible records the category, never the command.
assert.strictEqual(a.irreversible, true);
assert.deepStrictEqual(a.irreversible_categories, ['git-push']);
assert.ok(!json.includes(SECRET_CMD) && !csv.includes(SECRET_CMD) && !r.stdout.includes(SECRET_CMD));

// per-prompt.json and stdout contain no prompt text; id is an 8-hex hash.
assert.ok(!json.includes('SECRET_PROMPT_ONE') && !r.stdout.includes('SECRET_PROMPT_ONE'));
assert.ok(regs.every((x) => /^[0-9a-f]{8}$/.test(x.id)));
const stdout = JSON.parse(r.stdout);
assert.strictEqual(stdout.sidechain_unlinked, 1);
assert.strictEqual(stdout.eligible_prompts, 4);
assert.strictEqual(stdout.labels_csv_created, true);

// CSV: columns id,text,label; empty label; no cost.
const rows = pp.readCsv(csv);
assert.deepStrictEqual(rows[0], ['id', 'text', 'label']);
assert.strictEqual(rows.length, 5);
for (const l of rows.slice(1)) assert.strictEqual(l[2], '');
assert.ok(rows.some((l) => l[1].includes('SECRET_PROMPT_ONE')));
assert.ok(!/cost|usd|22\.5|turns/i.test(csv));

// Truncation to 240 and redaction.
{
  const h2 = fs.mkdtempSync(path.join(os.tmpdir(), 'diff2-'));
  const d = path.join(h2, 'projects', 'p');
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 's.jsonl'), jl(human('x'.repeat(500) + ' password=hunter2xyz', 'q1')));
  spawnSync(process.execPath, [CLI], { env: { ...process.env, COST_HOME: h2 } });
  const l = pp.readCsv(fs.readFileSync(path.join(h2, 'state', 'difficulty', 'labels.csv'), 'utf8'));
  assert.strictEqual(l[1][1].length, 240);
  fs.rmSync(h2, { recursive: true, force: true });
}

// Spearman for known cases.
assert.strictEqual(pp.spearman([1, 2, 3, 4], [10, 20, 30, 99]), 1);
assert.strictEqual(pp.spearman([1, 2, 3, 4], [9, 7, 5, 1]), -1);
assert.deepStrictEqual(pp.ranks([5, 5, 1, 9]), [2.5, 2.5, 1, 4]);
assert.strictEqual(pp.spearman([1, 1, 1], [1, 2, 3]), null);
// With ties: ranks x = [1.5,1.5,3,4], y = [1,2,3,4]; rho = 0.9486832980505138.
assert.ok(Math.abs(pp.spearman([1, 1, 2, 3], [1, 2, 3, 4]) - 0.9486832980505138) < 1e-12);

// Quartiles and verdict.
assert.deepStrictEqual(pp.quartiles([1, 2, 3, 4, 5]), { min: 1, q1: 2, median: 3, q3: 4, max: 5 });
assert.strictEqual(pp.verdict(0.5, 0.1).discard, false);
assert.strictEqual(pp.verdict(0.39, 0.1).discard, true);
assert.strictEqual(pp.verdict(0.8, 0.16).discard, true);
assert.strictEqual(pp.verdict(null, 0).discard, true);

// Heuristics.
assert.strictEqual(pp.signalsCorrection('This is WRONG'), true);
assert.strictEqual(pp.signalsCorrection('x'.repeat(80) + ' error'), false);
assert.strictEqual(pp.signalsCorrection('perfect, continue'), false);
assert.deepStrictEqual(pp.irreversibleCategories('DELETE FROM t WHERE id=1'), []);
assert.deepStrictEqual(pp.irreversibleCategories('DELETE FROM t'), ['delete-from']);
assert.deepStrictEqual(pp.irreversibleCategories('rm -rf x; Remove-Item y'), ['rm', 'remove-item']);

// --correlation: labels monotonic with cost => rho 1.
{
  const ids = regs.map((x) => x.id);
  const costs = Object.fromEntries(regs.map((x) => [x.id, x.cost_usd]));
  const order = [...ids].sort((x, y) => costs[x] - costs[y]);
  const label = Object.fromEntries(order.map((id, i) => [id, i + 1]));
  const labeled = ['id,text,label', ...ids.map((id) => `${id},"t, ""x""",${label[id]}`)].join('\n') + '\n';
  fs.writeFileSync(path.join(dir, 'labels.csv'), labeled);
  const rg = spawnSync(process.execPath, [CLI], { env: { ...process.env, COST_HOME: home }, encoding: 'utf8' });
  assert.strictEqual(rg.status, 0, rg.stderr);
  assert.strictEqual(JSON.parse(rg.stdout).labels_csv_created, false);
  assert.strictEqual(JSON.parse(rg.stdout).label_sample, 4);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'labels.csv'), 'utf8'), labeled);
  const rc = spawnSync(process.execPath, [CLI, '--correlation'], { env: { ...process.env, COST_HOME: home }, encoding: 'utf8' });
  assert.strictEqual(rc.status, 0, rc.stderr);
  const o = JSON.parse(rc.stdout);
  assert.strictEqual(o.n, 4);
  assert.ok(Math.abs(o.spearman_label_cost - 1) < 1e-12);
  assert.strictEqual(o.verdict.discard, false);
  assert.ok(/±0.2/.test(o.warning));
}

// Invalid option.
assert.strictEqual(spawnSync(process.execPath, [CLI, '--x'], { encoding: 'utf8' }).status, 2);

fs.rmSync(home, { recursive: true, force: true });
console.log('per-prompt.test.js: ok');
