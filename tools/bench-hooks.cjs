#!/usr/bin/env node
// Cold-start benchmark for Oathbound PreToolUse hooks.
// Measure spawn + full execution latency (stdin -> stdout) in ms.
// Usage: node tools/bench-hooks.cjs [--runs=25] [--bin=<native-binary-path>]
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { performance } = require('node:perf_hooks');

const ROOT = path.resolve(__dirname, '..');

function parseArgs(argv) {
  let runs = 25;
  let bin = null;
  for (const arg of argv) {
    if (arg.startsWith('--runs=')) runs = Math.max(1, Number(arg.slice(7)) || 25);
    else if (arg.startsWith('--bin=')) bin = arg.slice(6);
  }
  return { runs, bin };
}

function percentile(sorted, p) {
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

function measure(cmd, args, input, env, runs, warmup = 3) {
  const run = (stage) => {
    const result = spawnSync(cmd, args, { input, encoding: 'utf8', env });
    if (result.error) throw result.error;
    if (result.status !== 0) {
      const reason = result.signal ? `signal ${result.signal}` : `exit ${result.status}`;
      throw new Error(`${args[0]} failed during ${stage} (${reason})`);
    }
  };
  for (let i = 0; i < warmup; i++) run('warmup');
  const times = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    run('measurement');
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  return {
    min: times[0],
    p50: percentile(times, 50),
    p95: percentile(times, 95),
    max: times[times.length - 1],
  };
}

function defaultBin() {
  const ext = process.platform === 'win32' ? '.exe' : '';
  return path.join(ROOT, 'native', 'oathbound-hook', 'target', 'release', `oathbound-hook${ext}`);
}

function main() {
  const { runs, bin } = parseArgs(process.argv.slice(2));
  const targetBin = bin || defaultBin();
  if (!fs.existsSync(targetBin)) {
    console.error(`Binary not found: ${targetBin}`);
    process.exit(1);
  }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oathbound-bench-'));
  const env = { ...process.env, AGENT_AUDIT_DIR: tmpDir, CLAUDE_PLUGIN_DATA: tmpDir };

  const cases = [
    {
      name: 'plugin-agent-guard (allow)',
      subcmd: 'plugin-agent-guard',
      input: JSON.stringify({
        agent_id: 'bench-1',
        agent_type: 'oathbound:smith',
        tool_name: 'Bash',
        tool_input: { command: 'git status' },
      }),
    },
    {
      name: 'plugin-agent-guard (deny)',
      subcmd: 'plugin-agent-guard',
      input: JSON.stringify({
        agent_id: 'bench-2',
        agent_type: 'oathbound:smith',
        tool_name: 'Bash',
        tool_input: { command: 'git push origin main' },
      }),
    },
    {
      name: 'plugin-loop-guard (record)',
      subcmd: 'plugin-loop-guard',
      input: JSON.stringify({
        hook_event_name: 'PostToolUse',
        session_id: 'sess-12345678',
        agent_id: 'bench-4',
        agent_type: 'oathbound:scout',
        tool_name: 'Bash',
        tool_input: { command: 'npm test' },
        tool_response: { stdout: 'ok in 12ms\n'.repeat(200) },
      }),
    },
    {
      name: 'agent-audit (append)',
      subcmd: 'agent-audit',
      input: JSON.stringify({
        agent_id: 'bench-3',
        agent_type: 'oathbound:scout',
        session_id: 'sess-12345678',
        tool_name: 'Read',
        tool_use_id: 'tu-1',
      }),
    },
  ];

  try {
    console.log(`Benchmark: native (${targetBin}) | ${os.platform()}-${os.arch()} | runs=${runs}\n`);
    console.log('| Hook | min (ms) | p50 (ms) | p95 (ms) | max (ms) |');
    console.log('| --- | ---: | ---: | ---: | ---: |');
    for (const c of cases) {
      const stats = measure(targetBin, [c.subcmd], c.input, env, runs);
      console.log(
        `| ${c.name} | ${stats.min.toFixed(1)} | ${stats.p50.toFixed(1)} | ${stats.p95.toFixed(1)} | ${stats.max.toFixed(1)} |`
      );
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

try {
  main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
