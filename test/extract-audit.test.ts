import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';

test('Claude plugin decision rates count denied attempts and require complete, consistent keys', t => {
  const repo = resolve(import.meta.dirname, '..');
  const root = mkdtempSync(join(repo, 'test/.audit-fixture-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const claude = join(root, 'claude');
  mkdirSync(claude);
  const base = {
    ts: '2026-11-20T15:00:00Z',
    agent: 'oathbound:scout',
    agent_id: 'sub-1',
    session: 'parent',
    session_id: 'parent-session',
    tool: 'Read',
    attempt: true,
    install_mode: 'plugin',
    producer: { name: 'oathbound', version: '0.50.0-alpha.41' },
  };
  const allow = { ...base, tool_use_id: 'allowed' };
  const deny = { ...base, tool_use_id: 'denied', blocked: true };
  const write = (name: string, rows: unknown[]) =>
    writeFileSync(join(claude, name), rows.map(row => JSON.stringify(row)).join('\n') + '\n');
  const extract = (name: string) => {
    const output = join(root, name);
    execFileSync(process.execPath, [join(repo, 'tools/extract-audit.ts'),
      '--start', '2026-11-20', '--end', '2026-11-20', '--output', output,
      '--claude', claude, '--codex', join(root, 'codex'), '--gemini', join(root, 'gemini')]);
    return JSON.parse(readFileSync(join(output, 'metrics.json'), 'utf8')).by_cli.claude;
  };
  write('agent-audit.jsonl.1', [deny]);
  write('agent-audit.jsonl', [allow, deny, { ...base, attempt: undefined }]);
  const complete = extract('complete');
  assert.deepEqual(complete.by_type, { call: 2, block: 2 });
  assert.deepEqual(complete.plugin_decisions, {
    records: 3, without_key: 0, distinct_keys: 2, duplicate_records: 1,
    conflicting_keys: 0, distinct_blocks: 1, rate_denominator: 2, rate: 0.5,
  });
  write('agent-audit.jsonl', [allow, { ...allow, blocked: true }, base]);
  const incomplete = extract('incomplete').plugin_decisions;
  assert.equal(incomplete.conflicting_keys, 1);
  assert.equal(incomplete.without_key, 1);
  assert.equal(incomplete.rate, null);
});

test('extract-audit separates producer cohorts and correlates single-subagent mixed batches', t => {
  const repo = resolve(import.meta.dirname, '..');
  const root = mkdtempSync(join(repo, 'test/.audit-mixed-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const claude = join(root, 'claude');
  const agyTranscript = join(root, 'gemini', 'antigravity-cli', 'brain', 'parent-1', '.system_generated', 'logs');
  mkdirSync(claude, { recursive: true });
  mkdirSync(agyTranscript, { recursive: true });

  const claudeRows = [
    // Legacy unkeyed row
    { ts: '2026-11-20T15:00:00Z', agent: 'scout', agent_id: 'a0', session: 's0', tool: 'Read' },
    // Keyed non-plugin producer rows
    { ts: '2026-11-20T15:01:00Z', agent: 'scout', agent_id: 'a1', session: 's1', tool: 'Read', tool_use_id: 'k1', producer: { name: 'oathbound', version: '0.50.0-alpha.54' } },
    { ts: '2026-11-20T15:02:00Z', agent: 'scout', agent_id: 'a1', session: 's1', tool: 'Read', tool_use_id: 'k2', producer: { name: 'oathbound', version: '0.50.0-alpha.54' } },
    { ts: '2026-11-20T15:02:00Z', agent: 'scout', agent_id: 'a1', session: 's1', tool: 'Read', tool_use_id: 'k2', blocked: true, reason: 'read_limit', producer: { name: 'oathbound', version: '0.50.0-alpha.54' } },
  ];
  writeFileSync(join(claude, 'agent-audit.jsonl'), claudeRows.map(r => JSON.stringify(r)).join('\n') + '\n');

  const childId = '11111111-2222-3333-4444-555555555555';
  const transcriptRows = [
    // Mixed batch: run_command + single invoke_subagent
    {
      created_at: '2026-11-20T15:00:00Z', step_index: 10, source: 'MODEL', type: 'PLANNER_RESPONSE',
      tool_calls: [
        { name: 'run_command', args: {} },
        { name: 'invoke_subagent', args: { TypeName: 'smith' } },
      ],
    },
    { created_at: '2026-11-20T15:00:01Z', step_index: 11, source: 'MODEL', type: 'GENERIC', content: 'command ok' },
    {
      created_at: '2026-11-20T15:00:02Z', step_index: 12, source: 'MODEL', type: 'GENERIC',
      content: `Created the following subagent: { "conversationId": "${childId}" }`,
    },
    // Parallel multi-subagent batch: stays ambiguous
    {
      created_at: '2026-11-20T15:01:00Z', step_index: 20, source: 'MODEL', type: 'PLANNER_RESPONSE',
      tool_calls: [
        { name: 'invoke_subagent', args: { TypeName: 'assayer' } },
        { name: 'invoke_subagent', args: { TypeName: 'sentinel' } },
      ],
    },
  ];
  writeFileSync(join(agyTranscript, 'transcript.jsonl'), transcriptRows.map(r => JSON.stringify(r)).join('\n') + '\n');

  const out = join(root, 'out');
  execFileSync(process.execPath, [join(repo, 'tools/extract-audit.ts'),
    '--start', '2026-11-20', '--end', '2026-11-20', '--output', out,
    '--claude', claude, '--codex', join(root, 'codex'), '--gemini', join(root, 'gemini')]);

  const metrics = JSON.parse(readFileSync(join(out, 'metrics.json'), 'utf8'));
  const events = readFileSync(join(out, 'events.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));

  assert.equal(metrics.by_cli.claude.block_correlation.rate, null);
  assert.equal(metrics.by_cli.claude.cohort_correlation.with_producer.rate_denominator, 2);
  assert.equal(metrics.by_cli.claude.cohort_correlation.with_producer.rate, 0.5);
  assert.equal(metrics.by_cli.claude.cohort_correlation.legacy.calls_without_key, 1);

  assert.deepEqual(metrics.by_cli.agy.child_session_correlation, { confirmed: 1, ambiguous: 2 });
  const linked = events.find((e: any) => e.cli === 'agy' && e.agent === 'smith');
  assert.equal(linked.child_session, childId);
  assert.equal(linked.child_evidence.method, 'same_turn_creation');
});
