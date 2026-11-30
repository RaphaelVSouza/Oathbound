'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const DEFAULT_BIN = path.resolve(
  __dirname,
  '..',
  '..',
  'native',
  'oathbound-hook',
  'target',
  'release',
  process.platform === 'win32' ? 'oathbound-hook.exe' : 'oathbound-hook'
);
const BIN = process.env.OATHBOUND_HOOK_BIN || DEFAULT_BIN;

function runHook(subcmd, input, env = process.env) {
  // Host settings may export icon mode; tests expect the default unicode icons.
  const { OATHBOUND_STATUSLINE_ICONS, ...cleanEnv } = env;
  return spawnSync(BIN, [subcmd], {
    input: typeof input === 'string' ? input : JSON.stringify(input),
    encoding: 'utf8',
    env: cleanEnv,
  });
}

test('native hook: plugin-agent-guard applies guards by agent_type', { skip: !fs.existsSync(BIN) }, () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oathbound-native-test-'));
  const env = { ...process.env, AGENT_AUDIT_DIR: tmpDir };
  try {
    const read151 = { agent_id: 'a1', session_id: 'session-fixture', tool_use_id: 'read-denied',
      tool_name: 'Read', tool_input: { limit: 151 } };
    for (const agente of ['assayer', 'sentinel', 'scout', 'witness']) {
      const deny = runHook('plugin-agent-guard', { ...read151, agent_type: `oathbound:${agente}` }, env);
      assert.equal(deny.status, 0);
      const out = JSON.parse(deny.stdout);
      assert.equal(out.hookSpecificOutput.permissionDecision, 'deny');
      assert.match(out.hookSpecificOutput.permissionDecisionReason, /151/);

      const allow = runHook(
        'plugin-agent-guard',
        { ...read151, agent_type: `oathbound:${agente}`, tool_use_id: 'read-allowed', tool_input: { limit: 150 } },
        env
      );
      assert.equal(allow.status, 0);
      assert.equal(allow.stdout, '');
    }

    const commit = { agent_id: 'a2', tool_name: 'Bash', tool_input: { command: 'git commit -m x' } };
    for (const agente of ['smith', 'scribe', 'witness']) {
      const deny = runHook('plugin-agent-guard', { ...commit, agent_type: `oathbound:${agente}` }, env);
      const out = JSON.parse(deny.stdout);
      assert.equal(out.hookSpecificOutput.permissionDecision, 'deny');
      assert.match(out.hookSpecificOutput.permissionDecisionReason, /commit/);

      const allow = runHook(
        'plugin-agent-guard',
        { ...commit, agent_type: `oathbound:${agente}`, tool_input: { command: 'git status' } },
        env
      );
      assert.equal(allow.stdout, '');
    }

    const assayerCommit = runHook('plugin-agent-guard', { ...commit, agent_type: 'oathbound:assayer' }, env);
    assert.match(JSON.parse(assayerCommit.stdout).hookSpecificOutput.permissionDecisionReason, /read-only/);

    const witnessCheck = runHook('plugin-agent-guard', {
      agent_type: 'oathbound:witness', tool_name: 'Bash', tool_input: { command: 'node --test example.test.js' },
    }, env);
    assert.equal(witnessCheck.status, 0);
    assert.equal(witnessCheck.stdout, '');

    const other = runHook('plugin-agent-guard', { ...read151, agent_type: 'outro:scout' }, env);
    assert.equal(other.stdout, '');

    const invalid = runHook('plugin-agent-guard', '{not-json', env);
    assert.equal(JSON.parse(invalid.stdout).hookSpecificOutput.permissionDecision, 'deny');
    const rows = fs.readFileSync(path.join(tmpDir, 'agent-audit.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    const scout = rows.filter(row => row.agente === 'oathbound:scout');
    assert.deepEqual(scout.map(row => [row.tool_use_id, row.bloqueado === true]), [
      ['read-denied', true], ['read-allowed', false],
    ]);
    const version = fs.readFileSync(path.resolve(__dirname, '../../VERSION'), 'utf8').trim();
    assert.ok(scout.every(row => row.tentativa === true && row.sessao_id === 'session-fixture'
      && row.modo_instalacao === 'plugin' && row.produtor.versao === version));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('native hook: agent-audit writes a JSONL line without stdout', { skip: !fs.existsSync(BIN) }, () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oathbound-native-audit-'));
  const env = { ...process.env, AGENT_AUDIT_DIR: tmpDir };
  try {
    const res = runHook(
      'agent-audit',
      {
        agent_id: 'sub-42',
        agent_type: 'oathbound:scout',
        session_id: 'abcdef123456',
        tool_name: 'Read',
        tool_use_id: 'tu-99',
      },
      env
    );
    assert.equal(res.status, 0);
    assert.equal(res.stdout, '');
    const lines = fs.readFileSync(path.join(tmpDir, 'agent-audit.jsonl'), 'utf8').trim().split('\n');
    assert.equal(lines.length, 1);
    const rec = JSON.parse(lines[0]);
    assert.equal(rec.agent_id, 'sub-42');
    assert.equal(rec.agente, 'oathbound:scout');
    assert.equal(rec.sessao, 'abcdef12');
    assert.equal(rec.ferramenta, 'Read');
    assert.equal(rec.tool_use_id, 'tu-99');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Codex hooks record lifecycle and block only the evaluated command', { skip: !fs.existsSync(BIN) }, t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oathbound-codex-audit-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const env = { ...process.env, AGENT_AUDIT_DIR: dir };
  const events = ['SubagentStart', 'SubagentStop'];
  for (const event of events) {
    const result = runHook('codex-agent-audit', {
      hook_event_name: event, agent_id: 'sub-42', agent_type: 'scout', session_id: 'parent',
    }, env);
    assert.equal(result.status, 0);
    assert.equal(result.stdout, '');
  }
  const records = fs.readFileSync(path.join(dir, 'agent-audit.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(records.map(record => record.agent_id), ['sub-42', 'sub-42']);
  assert.deepEqual(records.map(record => record.ferramenta), events);
  const bash = command => ({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } });
  const allowed = runHook('destructive-guard', bash('git status'), env);
  assert.equal(allowed.status, 0);
  assert.equal(allowed.stdout, '');
  const denied = runHook('destructive-guard', bash('git commit -m x'), env);
  const sessionDecision = JSON.parse(denied.stdout).hookSpecificOutput;
  assert.equal(sessionDecision.permissionDecision, 'deny');
  assert.match(sessionDecision.permissionDecisionReason, /Oathbound command guard.*Matched the git commit rule/);

  const codexEnv = { ...process.env, CODEX_HOME: dir };
  delete codexEnv.AGENT_AUDIT_DIR;
  const main = runHook('codex-subagent-guard', bash('git commit -m x'), codexEnv);
  assert.equal(main.status, 0);
  assert.equal(main.stdout, '');
  const subagent = runHook('codex-subagent-guard', {
    ...bash('git commit -m x'), agent_id: 'sub-42', agent_type: 'scout', session_id: 'parent',
  }, codexEnv);
  assert.equal(subagent.status, 0);
  const decision = JSON.parse(subagent.stdout).hookSpecificOutput;
  assert.equal(decision.permissionDecision, 'deny');
  assert.match(decision.permissionDecisionReason, /Oathbound subagent guard.*Matched the git commit rule/);
  const block = JSON.parse(fs.readFileSync(path.join(dir, 'state', 'agent-audit.jsonl'), 'utf8'));
  assert.equal(block.sessao_id, 'parent');
  assert.equal(block.bloqueado, true);
});

test('native hook: statusline formats workspace, vcs, model, context, quota, and subagents', { skip: !fs.existsSync(BIN) }, () => {
  const repoRoot = path.resolve(__dirname, '..', '..');
  const payload = {
    workspace: { current_dir: repoRoot },
    vcs: { branch: 'main', dirty: true },
    model: { display_name: 'Gemini 2.5 Pro (High)', effort: 'high' },
    context_window: {
      used_percentage: 55,
      context_window_size: 200000,
      current_usage: { input_tokens: 20000, cache_read_input_tokens: 80000, output_tokens: 10000 },
    },
    quota: {
      'gemini-5h': { remaining_fraction: 0.82, reset_in_seconds: 5400 },
      'gemini-weekly': { remaining_fraction: 0.35 },
    },
    subagents: [
      { name: 'scout', status: 'running' },
      { name: 'smith', status: 'done' },
    ],
  };

  const rustRes = runHook('statusline', payload);
  assert.equal(rustRes.status, 0);
  assert.match(rustRes.stdout, /2\.5 Pro/);
  assert.match(rustRes.stdout, /45% left/);
  assert.match(rustRes.stdout, /main/);
  assert.match(rustRes.stdout, /⌖ scout/);
  assert.doesNotMatch(rustRes.stdout, /smith|\/compact/);
});

test('native statusline accepts Claude effort and rate limits', { skip: !fs.existsSync(BIN) }, () => {
  const result = runHook('statusline', {
    model: { display_name: 'Opus' },
    effort: { level: 'high' },
    context_window: { remaining_percentage: 10, used_percentage: 90 },
    rate_limits: { five_hour: { used_percentage: 16 }, seven_day: { used_percentage: 35 } },
  });
  assert.equal(result.status, 0);
  for (const text of ['Oathbound', 'Opus', '(high)', '10% left', '84% left', '65% left', '/compact']) {
    assert.ok(result.stdout.includes(text), text);
  }
});

test('native statusline shows session cost, duration, lines and tokens', { skip: !fs.existsSync(BIN) }, () => {
  const result = runHook('statusline', {
    model: { display_name: 'Opus' },
    context_window: { remaining_percentage: 60, total_input_tokens: 15500, total_output_tokens: 1200 },
    cost: { total_cost_usd: 0.01234, total_duration_ms: 4500000, total_lines_added: 156, total_lines_removed: 23 },
  });
  assert.equal(result.status, 0);
  for (const text of ['0.01', '1h15m', '+156', '-23', '15.5k', '1.2k']) {
    assert.ok(result.stdout.includes(text), text);
  }
});
