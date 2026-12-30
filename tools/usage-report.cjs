#!/usr/bin/env node
'use strict';

// Token usage of OpenCode sessions, from the local OpenCode database (read-only). Only the session tables are read,
// and no titles, prompts or file contents are printed.

const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

// Input-equivalent weights. An assumption for comparing token types, not a price list.
const WEIGHTS = { input: 1, cacheWrite: 1.25, cacheRead: 0.1, output: 5 };
const LARGE_CONTEXT = 100_000;

const weigh = (t) => t.input * WEIGHTS.input + t.cacheWrite * WEIGHTS.cacheWrite + t.cacheRead * WEIGHTS.cacheRead + t.output * WEIGHTS.output;
const empty = () => ({ steps: 0, input: 0, cacheWrite: 0, cacheRead: 0, output: 0 });

function add(total, tokens) {
  total.steps += 1;
  total.input += tokens.input ?? 0;
  total.cacheWrite += tokens.cache?.write ?? 0;
  total.cacheRead += tokens.cache?.read ?? 0;
  total.output += (tokens.output ?? 0) + (tokens.reasoning ?? 0);
}

// A call refused by a plugin hook is stored as an error of type `unknown`; a tool that ran and failed is not. Matching
// the type avoids a list of guard messages. The plugin's page tool reports its own failures the same way.
function isRefusal(state) {
  return state?.status === 'error' && state.error?.type === 'unknown' && !String(state.error.message).startsWith('Oathbound page:');
}

// A row that is not JSON is skipped: V8's error message would quote its content.
function parse(data) {
  try {
    return JSON.parse(data);
  } catch {
    return null;
  }
}

/**
 * @param {import('node:sqlite').DatabaseSync} db OpenCode database.
 * @param {{since?: number}} [options] `since`: ignore steps and calls before this Unix time in milliseconds.
 */
function summarize(db, { since = 0 } = {}) {
  const sessions = new Map(db.prepare('select id, parent_id, agent from session_v2').all().map((s) => [s.id, s]));
  const active = new Set();
  const total = empty();
  const roles = {};
  const models = {};
  let largeContext = 0;

  const rows = db.prepare("select session_id, type, data from session_message where type in ('assistant', 'compaction') and time_created >= ?");
  for (const row of rows.iterate(since)) {
    const session = sessions.get(row.session_id);
    if (!session) continue;
    const data = parse(row.data);
    if (!data?.tokens) continue;
    active.add(session.id);
    const role = session.parent_id ? session.agent ?? data.agent ?? 'unknown' : 'main';
    const model = data.model ? `${data.model.providerID}/${data.model.id}` : 'unknown';
    add(total, data.tokens);
    add(roles[role] ??= empty(), data.tokens);
    add(models[model] ??= empty(), data.tokens);
    const prompt = (data.tokens.input ?? 0) + (data.tokens.cache?.read ?? 0) + (data.tokens.cache?.write ?? 0);
    if (role === 'main' && row.type === 'assistant' && prompt > LARGE_CONTEXT) {
      const step = empty();
      add(step, data.tokens);
      largeContext += weigh(step);
    }
  }

  const refusals = {};
  for (const row of db.prepare("select session_id, data from session_part where type = 'tool' and time_created >= ?").iterate(since)) {
    const session = sessions.get(row.session_id);
    if (!session?.agent?.startsWith('oathbound-')) continue;
    const { name, state } = parse(row.data) ?? {};
    if (!isRefusal(state)) continue;
    const key = `${session.agent} ${name}`;
    refusals[key] = (refusals[key] ?? 0) + 1;
  }

  const rank = (groups) => Object.entries(groups)
    .map(([name, t]) => ({ name, ...t, weighted: weigh(t), share: weigh(t) / (weigh(total) || 1) }))
    .sort((a, b) => b.weighted - a.weighted);
  return {
    sessions: active.size,
    subagents: [...active].filter((id) => sessions.get(id).parent_id).length,
    total: { ...total, weighted: weigh(total) },
    largeContextShare: largeContext / (weigh(total) || 1),
    roles: rank(roles),
    models: rank(models),
    refusals,
  };
}

function format(report) {
  const k = (n) => `${Math.round(n / 1000)}K`;
  const percent = (n) => `${(n * 100).toFixed(1)}%`;
  const t = report.total;
  const group = (title, rows) => [
    '', title,
    ...rows.map((r) => `  ${r.name}: ${percent(r.share)} (steps ${r.steps}, input ${k(r.input)}, cache write ${k(r.cacheWrite)}, cache read ${k(r.cacheRead)}, output ${k(r.output)})`),
  ];
  return [
    `Sessions: ${report.sessions} (subagents ${report.subagents}), steps: ${t.steps}`,
    `Tokens: input ${k(t.input)}, cache write ${k(t.cacheWrite)}, cache read ${k(t.cacheRead)}, output ${k(t.output)}`,
    `Weighted: ${k(t.weighted)} (cache read x${WEIGHTS.cacheRead}, cache write x${WEIGHTS.cacheWrite}, output x${WEIGHTS.output})`,
    `Main-session steps above ${k(LARGE_CONTEXT)} context: ${percent(report.largeContextShare)} of weighted`,
    ...group('By role', report.roles),
    ...group('By model', report.models),
    '', 'Refused calls of Oathbound roles',
    ...Object.entries(report.refusals).sort((a, b) => b[1] - a[1]).map(([name, n]) => `  ${name}: ${n}`),
  ].join('\n');
}

function main(argv) {
  const usage = 'Usage: node tools/usage-report.cjs [--db <opencode.db>] [--days <n>] [--json]';
  const options = { db: path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'opencode', 'opencode.db') };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--json') options.json = true;
    else if (argv[i] === '--db' && argv[i + 1]) options.db = argv[++i];
    else if (argv[i] === '--days' && Number(argv[i + 1]) > 0) options.since = Date.now() - Number(argv[++i]) * 86_400_000;
    else throw new Error(usage);
  }
  const db = new DatabaseSync(options.db, { readOnly: true });
  try {
    const report = summarize(db, options);
    console.log(options.json ? JSON.stringify(report, null, 2) : format(report));
  } finally {
    db.close();
  }
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { summarize, format };
