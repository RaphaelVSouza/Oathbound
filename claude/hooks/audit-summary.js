#!/usr/bin/env node
'use strict';
// Audit trail summary by month and agent.
//   node ~/.claude/hooks/audit-summary.js [YYYY-MM] [--json]
// Reads state/agent-audit.jsonl and rotated files (.1, .2...). Variable: AGENT_AUDIT_DIR.
const fs = require('fs');
const os = require('os');
const path = require('path');

function readLines(dir) {
  const base = 'agent-audit.jsonl';
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => n === base || n.startsWith(base + '.')); } catch { return []; }
  const out = [];
  for (const n of names) {
    for (const l of fs.readFileSync(path.join(dir, n), 'utf8').split('\n')) {
      if (!l.trim()) continue;
      try { out.push(JSON.parse(l)); } catch { /* corrupt line: skip */ }
    }
  }
  return out;
}

function summarize(records, month) {
  const byMonth = {};
  for (const r of records) {
    const m = String(r.ts || '').slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(m) || (month && m !== month)) continue;
    if (!r.agent) continue; // record in the Portuguese format used before ADR-0034
    const a = (byMonth[m] ||= {});
    const e = (a[r.agent] ||= { calls: 0, blocks: 0, errors: 0, sessions: new Set(), agents: new Set(), tools: {}, reasons: {}, pairs: {} });
    if (r.session) e.sessions.add(r.session);
    if (r.agent_id) e.agents.add(r.agent_id);
    // A denied call generates two lines (the call from the global hook and the denial from the guard,
    // with blocked:true). The blocked:true line counts only as a block; the call was already counted.
    // A denial without the call line (failed global hook) becomes an orphan and is added below.
    const key = JSON.stringify([r.agent_id, r.tool, r.tool_use_id]);
    const p = (e.pairs[key] ||= { calls: 0, blocks: 0, tool: r.tool });
    if (r.blocked) {
      e.blocks++;
      p.blocks++;
      const reason = r.reason || 'no reason';
      e.reasons[reason] = (e.reasons[reason] || 0) + 1;
    } else {
      e.calls++;
      p.calls++;
      if (r.error) e.errors++; // unreadable, large, or slow payload: the call existed, its content was not read
      e.tools[r.tool] = (e.tools[r.tool] || 0) + 1;
    }
  }
  const res = {};
  for (const [m, agents] of Object.entries(byMonth)) {
    res[m] = {};
    for (const [n, e] of Object.entries(agents)) {
      let orphans = 0;
      for (const p of Object.values(e.pairs)) {
        const missing = Math.max(0, p.blocks - p.calls);
        orphans += missing;
        e.tools[p.tool] = (e.tools[p.tool] || 0) + missing;
      }
      const calls = e.calls + orphans;
      res[m][n] = {
        calls, blocks: e.blocks, orphans, errors: e.errors,
        block_rate: calls ? +(e.blocks / calls).toFixed(3) : 0,
        runs: e.agents.size, sessions: e.sessions.size,
        tools: e.tools, reasons: e.reasons,
      };
    }
  }
  return res;
}

function format(res) {
  const lines = [];
  for (const m of Object.keys(res).sort()) {
    lines.push(`## ${m}`);
    lines.push('agent\truns\tcalls\tblocks\trate\ttools');
    for (const [n, e] of Object.entries(res[m]).sort((a, b) => b[1].calls - a[1].calls)) {
      const tools = Object.entries(e.tools).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}:${v}`).join(' ');
      lines.push(`${n}\t${e.runs}\t${e.calls}\t${e.blocks}\t${(e.block_rate * 100).toFixed(1)}%\t${tools}`);
    }
    const reasons = {};
    for (const e of Object.values(res[m])) for (const [k, v] of Object.entries(e.reasons)) reasons[k] = (reasons[k] || 0) + v;
    for (const [k, v] of Object.entries(reasons).sort((a, b) => b[1] - a[1]).slice(0, 5)) lines.push(`  block x${v}: ${k}`);
    lines.push('');
  }
  return lines.join('\n') || 'no records\n';
}

module.exports = { readLines, summarize, format };

if (require.main === module) {
  const args = process.argv.slice(2);
  const month = args.find((a) => /^\d{4}-\d{2}$/.test(a));
  const dir = process.env.AGENT_AUDIT_DIR || path.join(os.homedir(), '.claude', 'state');
  const res = summarize(readLines(dir), month);
  process.stdout.write(args.includes('--json') ? JSON.stringify(res, null, 2) + '\n' : format(res));
}
