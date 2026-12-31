#!/usr/bin/env node
'use strict';

// Token usage of OpenCode sessions, from the local OpenCode database (read-only). Only the session tables are read,
// and no titles, prompts or file contents are printed.

const os = require('node:os');
const path = require('node:path');
const { readFileSync } = require('node:fs');
const { DatabaseSync } = require('node:sqlite');

// Input-equivalent weights. An assumption for comparing token types, not a price list.
const WEIGHTS = { input: 1, cacheWrite: 1.25, cacheRead: 0.1, output: 5 };
const LARGE_CONTEXT = 100_000;

const weigh = (t) => t.input * WEIGHTS.input + t.cacheWrite * WEIGHTS.cacheWrite + t.cacheRead * WEIGHTS.cacheRead + t.output * WEIGHTS.output;
const count = (value) => Number.isSafeInteger(value) && value >= 0 ? value : 0;
const empty = () => ({
  steps: 0, assistantSteps: 0, compactionSteps: 0, input: 0, cacheWrite: 0,
  cacheRead: 0, output: 0, outputTokens: 0, reasoning: 0, reportedTokens: 0,
});

function add(total, { input, cacheWrite, cacheRead, outputTokens, reasoning }, type) {
  total.steps += 1;
  total[type === 'assistant' ? 'assistantSteps' : 'compactionSteps'] += 1;
  total.input += input;
  total.cacheWrite += cacheWrite;
  total.cacheRead += cacheRead;
  total.output += outputTokens + reasoning;
  total.outputTokens += outputTokens;
  total.reasoning += reasoning;
  total.reportedTokens += input + cacheWrite + cacheRead + outputTokens + reasoning;
}

// A call refused by a plugin hook is stored as an error of type `unknown`; a tool that ran and failed is not. Matching
// the type avoids a list of guard messages. The plugin's page tool reports its own failures the same way.
function isRefusal(state) {
  return state?.status === 'error' && state.error?.type === 'unknown' && !String(state.error.message).startsWith('Oathbound page:');
}

function toolOutcome({ name, state }) {
  return { name, loaded: name === 'skill' && state?.status === 'completed', refused: isRefusal(state) };
}

// A row that is not JSON is skipped: V8's error message would quote its content.
function parse(data) {
  try {
    return JSON.parse(data);
  } catch {
    return null;
  }
}

function rootResolver(sessions) {
  const roots = new Map();
  return (id) => {
    const seen = new Set();
    let current = id;
    while (!roots.has(current) && !seen.has(current) && sessions.get(current)?.parent_id) {
      seen.add(current);
      current = sessions.get(current).parent_id;
    }
    const knownRoot = sessions.has(current) && !seen.has(current) ? current : null;
    const root = roots.has(current) ? roots.get(current) : knownRoot;
    for (const member of seen) roots.set(member, root);
    roots.set(current, root);
    return root;
  };
}

function readApprovalLog(file) {
  let found = false;
  const entries = [`${file}.1`, file].flatMap((name) => {
    try {
      const content = readFileSync(name, 'utf8');
      found = true;
      return content.split('\n').map(parse).filter(Boolean);
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  });
  if (!found) throw new Error('Approval log and its rotated copy were not found.');
  return entries;
}

/**
 * @param {import('node:sqlite').DatabaseSync} db OpenCode database.
 * @param {{since?: number, root?: string, approvals?: object[]}} [options]
 */
function summarize(db, { since = 0, root, approvals } = {}) {
  const sessions = new Map(db.prepare('select id, parent_id, agent from session_v2').all().map((s) => [s.id, s]));
  if (root !== undefined && (!sessions.has(root) || sessions.get(root).parent_id)) throw new Error('Expected an existing root session ID.');
  const rootFor = rootResolver(sessions);
  const tasks = new Map();
  function taskFor(id) {
    if (!tasks.has(id)) {
      tasks.set(id, {
        root: id, sessions: 0, subagents: 0, usage: empty(), refusedCalls: 0,
        skills: { attachments: 0, toolLoads: 0, activations: 0 },
        approvals: approvals === undefined ? null : { requests: 0, once: 0, always: 0, reject: 0 },
      });
    }
    return tasks.get(id);
  }
  const included = (id) => root === undefined || rootFor(id) === root;
  if (root !== undefined) taskFor(root);
  const active = new Set();
  const total = empty();
  const roles = Object.create(null);
  const models = Object.create(null);
  const refusals = {};
  const inlineTools = new Map();
  let largeContext = 0;

  function recordTool(session, { name, loaded, refused }) {
    const taskID = rootFor(session.id);
    if (loaded) taskFor(taskID).skills.toolLoads += 1;
    if (!refused || !session.agent?.startsWith('oathbound-')) return;
    taskFor(taskID).refusedCalls += 1;
    const key = `${session.agent} ${name}`;
    refusals[key] = (refusals[key] ?? 0) + 1;
  }

  const rows = db.prepare(`select id, session_id, type,
    case when type in ('assistant', 'compaction') then data end as data,
    case when type = 'user' and json_valid(data) then json_array_length(data, '$.skills') end as attachments
    from session_message where type in ('assistant', 'compaction', 'skill', 'user') and time_created >= ?`);
  for (const row of rows.iterate(since)) {
    const session = sessions.get(row.session_id);
    if (!session || !included(session.id)) continue;
    const taskID = rootFor(session.id);
    if (row.type === 'skill' || row.attachments > 0) {
      const skills = taskFor(taskID).skills;
      skills.activations += Number(row.type === 'skill');
      skills.attachments += row.attachments ?? 0;
    }
    if (row.data === null) continue;
    const data = parse(row.data);
    // Prefer a normalized row if both layouts contain the same call.
    if (row.type === 'assistant' && Array.isArray(data?.content)) {
      for (const part of data.content) {
        if (part?.type !== 'tool') continue;
        const tool = toolOutcome(part);
        if (typeof part.id !== 'string' || typeof row.id !== 'string') {
          recordTool(session, tool);
          continue;
        }
        inlineTools.set(JSON.stringify([row.id, part.id]), { session, tool });
      }
    }
    if (!data?.tokens || typeof data.tokens !== 'object' || Array.isArray(data.tokens)) continue;
    const tokens = {
      input: count(data.tokens.input), cacheWrite: count(data.tokens.cache?.write), cacheRead: count(data.tokens.cache?.read),
      outputTokens: count(data.tokens.output), reasoning: count(data.tokens.reasoning),
    };
    active.add(session.id);
    const role = session.parent_id ? session.agent ?? data.agent ?? 'unknown' : 'main';
    const model = data.model ? `${data.model.providerID}/${data.model.id}` : 'unknown';
    add(total, tokens, row.type);
    add(roles[role] ??= empty(), tokens, row.type);
    add(models[model] ??= empty(), tokens, row.type);
    add(taskFor(taskID).usage, tokens, row.type);
    const prompt = tokens.input + tokens.cacheRead + tokens.cacheWrite;
    if (role === 'main' && row.type === 'assistant' && prompt > LARGE_CONTEXT) {
      const step = empty();
      add(step, tokens, row.type);
      largeContext += weigh(step);
    }
  }
  for (const id of active) {
    const task = taskFor(rootFor(id));
    task.sessions += 1;
    if (sessions.get(id).parent_id) task.subagents += 1;
  }

  let previousCall;
  const parts = db.prepare(`select message_id, call_id, session_id, data from session_part
    where type = 'tool' and time_created >= ? order by message_id, call_id, ordinal desc`);
  for (const row of parts.iterate(since)) {
    const session = sessions.get(row.session_id);
    if (!session || !included(session.id)) continue;
    const tool = parse(row.data);
    if (!tool) continue;
    if (typeof row.call_id === 'string') {
      const key = JSON.stringify([row.message_id, row.call_id]);
      if (key === previousCall) continue;
      inlineTools.delete(key);
      previousCall = key;
    }
    recordTool(session, toolOutcome(tool));
  }
  for (const { session, tool } of inlineTools.values()) recordTool(session, tool);

  const seenEvents = new Set();
  for (const entry of approvals ?? []) {
    if (typeof entry?.eventID !== 'string' || seenEvents.has(entry.eventID)
        || typeof entry.time !== 'string' || !(Date.parse(entry.time) >= since)
        || !sessions.has(entry.session) || !included(entry.session)) continue;
    const counter = entry.kind === 'permission-asked' ? 'requests' : entry.reply;
    if (entry.kind !== 'permission-asked' && (entry.kind !== 'permission-replied' || !['once', 'always', 'reject'].includes(counter))) continue;
    seenEvents.add(entry.eventID);
    taskFor(rootFor(entry.session)).approvals[counter] += 1;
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
    tasks: [...tasks.values()].sort((a, b) => b.usage.reportedTokens - a.usage.reportedTokens || String(a.root).localeCompare(String(b.root))),
  };
}

function format(report, { perTask = false } = {}) {
  const k = (n) => `${Math.round(n / 1000)}K`;
  const percent = (n) => `${(n * 100).toFixed(1)}%`;
  const label = (value) => String(value).replace(/\p{Cc}/gu, '\uFFFD');
  const t = report.total;
  const group = (title, rows) => [
    '', title,
    ...rows.map((r) => `  ${label(r.name)}: ${percent(r.share)} (steps ${r.steps}, input ${k(r.input)}, cache write ${k(r.cacheWrite)}, cache read ${k(r.cacheRead)}, output ${k(r.output)})`),
  ];
  return [
    `Sessions: ${report.sessions} (subagents ${report.subagents}), steps: ${t.steps}`,
    `Tokens: input ${k(t.input)}, cache write ${k(t.cacheWrite)}, cache read ${k(t.cacheRead)}, output ${k(t.output)}`,
    `Weighted: ${k(t.weighted)} (cache read x${WEIGHTS.cacheRead}, cache write x${WEIGHTS.cacheWrite}, output x${WEIGHTS.output})`,
    `Main-session steps above ${k(LARGE_CONTEXT)} context: ${percent(report.largeContextShare)} of weighted`,
    ...group('By role', report.roles),
    ...group('By model', report.models),
    '', 'Refused calls of Oathbound roles',
    ...Object.entries(report.refusals).sort((a, b) => b[1] - a[1]).map(([name, n]) => `  ${label(name)}: ${n}`),
    ...(perTask ? ['', 'By root session (raw token counts)', ...report.tasks.map((task) => {
      const { usage, skills, approvals } = task;
      const decisions = approvals ? `${approvals.requests} requests, ${approvals.once} once, ${approvals.always} always, ${approvals.reject} reject (observed)` : 'unavailable';
      return `  ${label(task.root ?? '(unresolved ancestry)')}: ${usage.reportedTokens} tokens (input ${usage.input}, cache read ${usage.cacheRead}, cache write ${usage.cacheWrite}, output ${usage.outputTokens}, reasoning ${usage.reasoning}); steps ${usage.assistantSteps} assistant, ${usage.compactionSteps} compaction; skill attachments ${skills.attachments}, tool loads ${skills.toolLoads}, activations ${skills.activations}; approvals ${decisions}; refused calls ${task.refusedCalls}`;
    })] : []),
  ].join('\n');
}

function main(argv) {
  const usage = 'Usage: node tools/usage-report.cjs [--db <opencode.db>] [--days <n>] [--root <id>] [--per-task] [--approval-log <path>] [--json]';
  const options = { db: path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'opencode', 'opencode.db') };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--json') options.json = true;
    else if (argv[i] === '--per-task') options.perTask = true;
    else if (argv[i] === '--root' && argv[i + 1]) options.root = argv[++i];
    else if (argv[i] === '--approval-log' && argv[i + 1]) options.approvals = readApprovalLog(argv[++i]);
    else if (argv[i] === '--db' && argv[i + 1]) options.db = argv[++i];
    else if (argv[i] === '--days' && Number(argv[i + 1]) > 0) options.since = Date.now() - Number(argv[++i]) * 86_400_000;
    else throw new Error(usage);
  }
  const db = new DatabaseSync(options.db, { readOnly: true });
  try {
    db.exec('begin');
    const report = summarize(db, options);
    const output = options.json
      ? JSON.stringify(report, null, 2).replace(/[\u007F-\u009F]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`)
      : format(report, { perTask: options.perTask || options.root !== undefined });
    console.log(output);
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
