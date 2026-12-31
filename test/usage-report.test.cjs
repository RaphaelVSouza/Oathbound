'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { summarize, format } = require('../tools/usage-report.cjs');
const { eventStreams, host, load, needsBinary, pluginSetup, settle, tmp } = require('./opencode-host.cjs');

function database(file = ':memory:') {
  const db = new DatabaseSync(file);
  db.exec(`create table session_v2 (id text, parent_id text, agent text, time_created integer);
    create table session_message (session_id text, type text, data text, time_created integer, id text);
    create table session_part (session_id text, type text, data text, time_created integer, message_id text, call_id text, ordinal integer);`);
  const session = db.prepare('insert into session_v2 values (?, ?, ?, ?)');
  const message = db.prepare("insert into session_message (session_id, type, data, time_created) values (?, 'assistant', ?, ?)");
  const part = db.prepare("insert into session_part (session_id, type, data, time_created) values (?, 'tool', ?, 2000)");
  const tokens = (input, read) => JSON.stringify({ model: { providerID: 'p', id: 'm' }, tokens: { input, output: 10, reasoning: 0, cache: { read, write: 0 } } });
  session.run('root', null, 'build', 2000);
  session.run('child', 'root', 'oathbound-assayer', 2000);
  // Started before the window: only its step inside the window counts.
  session.run('old', null, 'build', 1);
  message.run('root', tokens(150_000, 0), 2000);
  message.run('child', tokens(100, 1000), 2000);
  message.run('old', tokens(999, 0), 1);
  message.run('old', tokens(50, 0), 2000);
  message.run('root', 'not json secret', 2000);
  const failed = (name, type, message) => JSON.stringify({ name, state: { status: 'error', error: { type, message } } });
  const refused = failed('shell', 'unknown', 'publish is a remote write');
  part.run('child', refused);
  part.run('root', refused);
  part.run('child', failed('glob', 'tool.execution', 'Search path does not exist'));
  part.run('child', failed('oathbound_page', 'unknown', 'Oathbound page: the server answered HTTP 404.'));
  part.run('child', 'not json secret');
  return db;
}

test('groups weighted tokens by role and counts only refused calls of Oathbound roles, within the window', (t) => {
  const db = database();
  t.after(() => db.close());
  const report = summarize(db, { since: 1000 });
  assert.equal(report.sessions, 3);
  assert.equal(report.subagents, 1);
  assert.equal(report.total.weighted, 150_000 + 50 + 100 + 100 + 50 + 100);
  assert.deepEqual(report.roles.map((r) => [r.name, r.weighted]), [['main', 150_150], ['oathbound-assayer', 250]]);
  assert.equal(report.largeContextShare, 150_050 / 150_400);
  assert.deepEqual(report.refusals, { 'oathbound-assayer shell': 1 });
  assert.match(format(report), /oathbound-assayer shell: 1/);
  assert.doesNotMatch(format(report), /By root session/);
});

test('groups nested sessions, raw token categories, skill signals and approval events under the selected root', (t) => {
  const db = database();
  t.after(() => db.close());
  db.exec(`insert into session_v2 values ('nested', 'child', 'oathbound-witness', 2000);
    insert into session_message (session_id, type, data, time_created) values
      ('nested', 'compaction', '{"tokens":{"input":7,"output":12,"reasoning":13,"cache":{"write":17,"read":19}}}', 2000),
      ('nested', 'skill', '{"text":"synthetic fixture content"}', 2000),
      ('root', 'user', '{"skills":[{},{}],"text":"synthetic fixture content"}', 2000),
      ('root', 'user', 'malformed fixture', 2000);
    insert into session_part (session_id, type, data, time_created) values ('child', 'tool', '{"name":"skill","state":{"status":"completed"}}', 2000),
      ('nested', 'tool', '{"name":"skill","state":{"status":"error","error":{"type":"tool.execution"}}}', 2000);`);
  const time = new Date(2000).toISOString();
  const asked = { kind: 'permission-asked', session: 'child', eventID: 'asked', time };
  const approvals = [
    asked, asked,
    { ...asked, session: 'old', eventID: 'other' },
    { ...asked, session: 'nested', eventID: 'reply', kind: 'permission-replied', reply: 'once' },
    { ...asked, eventID: 'earlier', time: new Date(1).toISOString() },
    { ...asked, eventID: 'invalid', kind: 'permission-replied', reply: 'requests' },
  ];
  const report = summarize(db, { root: 'root', approvals, since: 1000 });
  assert.equal(report.tasks.length, 1);
  assert.deepEqual(report.tasks[0], {
    root: 'root', sessions: 3, subagents: 2, refusedCalls: 1,
    usage: {
      steps: 3, assistantSteps: 2, compactionSteps: 1, input: 150_107, cacheWrite: 17,
      cacheRead: 1019, output: 45, outputTokens: 32, reasoning: 13, reportedTokens: 151_188,
    },
    skills: { attachments: 2, toolLoads: 1, activations: 1 },
    approvals: { requests: 1, once: 1, always: 0, reject: 0 },
  });
  for (const output of [JSON.stringify(report), format(report, { perTask: true })]) {
    assert.doesNotMatch(output, /synthetic fixture content|malformed fixture/);
  }
  assert.match(format(report, { perTask: true }), /root: 151188 tokens/);
  assert.throws(() => summarize(db, { root: 'nested' }), /existing root session ID/);
  assert.equal(summarize(db).tasks.find((task) => task.root === 'root').approvals, null);
});

test('broken ancestry stays unresolved instead of inflating an unrelated root', (t) => {
  const db = database();
  t.after(() => db.close());
  db.exec(`insert into session_v2 values ('orphan', 'missing', null, 2000),
    ('cycle-a', 'cycle-b', null, 2000), ('cycle-b', 'cycle-a', null, 2000);
    insert into session_message (session_id, type, data, time_created) values ('orphan', 'assistant', '{"tokens":{"input":23}}', 2000),
      ('cycle-b', 'assistant', '{"tokens":{"input":29}}', 2000);`);
  const report = summarize(db);
  assert.equal(report.tasks.find((task) => task.root === null).usage.input, 52);
  assert.equal(report.tasks.find((task) => task.root === 'root').usage.input, 150_100);
});

test('malformed token values do not affect sums or enter report output', (t) => {
  const db = database();
  t.after(() => db.close());
  const data = {
    model: { providerID: 'p', id: 'id\u001B[1m' },
    tokens: { input: 'fixture text', output: -1, reasoning: 2, cache: { read: 3, write: {} } },
  };
  db.prepare("insert into session_message (session_id, type, data, time_created) values ('root', 'assistant', ?, 2000)").run(JSON.stringify(data));
  const report = summarize(db, { root: 'root' });
  assert.equal(report.total.reportedTokens, 151_125);
  assert.doesNotMatch(JSON.stringify(report), /fixture text/);
  assert.equal(format(report).includes('\u001B'), false);
});

test('counts inline tool parts without token metadata and prefers rows for the same message and call', (t) => {
  const db = database();
  t.after(() => db.close());
  const content = [
    { type: 'tool', id: 'call-a', name: 'skill', state: { status: 'completed' } },
    { type: 'tool', id: 'call-b', name: 'read', state: { status: 'error', error: { type: 'unknown' } } },
    { type: 'text', text: 'fixture text' },
  ];
  const message = db.prepare("insert into session_message values ('child', 'assistant', ?, ?, ?)");
  message.run(JSON.stringify({ content }), 2000, 'mixed');
  message.run(JSON.stringify({ content: [content[0]] }), 2000, 'different-message');
  message.run(JSON.stringify({ content }), 1, 'old-message');
  const part = db.prepare("insert into session_part values ('child', 'tool', ?, 2000, 'mixed', 'call-a', ?)");
  part.run(JSON.stringify(content[0]), 0);
  part.run(JSON.stringify(content[0]), 1);
  const report = summarize(db, { root: 'root', since: 1000 });
  assert.equal(report.tasks[0].skills.toolLoads, 2);
  assert.equal(report.tasks[0].refusedCalls, 2);
  assert.equal(report.total.assistantSteps, 2);
  assert.doesNotMatch(JSON.stringify(report), /fixture text/);
});

test('CLI combines retained log generations and deduplicates by event ID', (t) => {
  const dir = tmp(t);
  const dbPath = path.join(dir, 'fixture.db');
  const db = database(dbPath);
  const name = 'id\u009B1m';
  db.prepare("insert into session_message (session_id, type, data, time_created) values ('root', 'assistant', ?, 2000)")
    .run(JSON.stringify({ model: { providerID: 'p', id: name }, tokens: { input: 1 } }));
  db.close();
  const log = path.join(dir, 'agent.jsonl');
  const asked = { time: new Date(2000).toISOString(), kind: 'permission-asked', session: 'child', eventID: 'ask' };
  fs.writeFileSync(`${log}.1`, `${JSON.stringify(asked)}\n`);
  fs.writeFileSync(log, `${JSON.stringify(asked)}\n${JSON.stringify({ ...asked, kind: 'permission-replied', eventID: 'reply', reply: 'reject' })}\ninvalid`);
  const output = execFileSync(process.execPath, [
    path.join(__dirname, '..', 'tools', 'usage-report.cjs'), '--db', dbPath, '--root', 'root', '--approval-log', log, '--json',
  ], { encoding: 'utf8' });
  assert.equal(output.includes('\u009B'), false);
  assert.ok(JSON.parse(output).models.some((model) => model.name === `p/${name}`));
  assert.deepEqual(JSON.parse(output).tasks[0].approvals, { requests: 1, once: 0, always: 0, reject: 1 });
});

test('approval capture logs identifiers and the decision only, then stops on cleanup', async () => {
  const { followApprovals } = await load('agent-log.js');
  const h = host();
  const streams = eventStreams(h.ctx);
  const stop = followApprovals(h.ctx, h.log);
  const [stream] = streams;
  try {
    assert.deepEqual(stream.types, ['permission.asked', 'permission.replied']);
    stream.push({ id: 'ask', type: 'permission.asked', data: { sessionID: 'child', resources: ['fixture text'], message: 'fixture text' } });
    stream.push({ id: 'reply', type: 'permission.replied', data: { sessionID: 'child', reply: 'always', requestID: 'local-request' } });
    stream.push({ id: 'invalid', type: 'permission.replied', data: { sessionID: 'child', reply: 'fixture text' } });
    await settle();
    assert.deepEqual(h.logged, [
      { kind: 'permission-asked', session: 'child', eventID: 'ask' },
      { kind: 'permission-replied', session: 'child', eventID: 'reply', reply: 'always' },
    ]);
  } finally {
    stop();
  }
  assert.equal(stream.signal.aborted, true);
});

test('packaged plugin subscribes to approval events only when explicitly enabled', needsBinary, async (t) => {
  const setup = await pluginSetup(t);
  const options = { monitor: false, contextRules: false };
  await setup({ ...options, agentLog: {} });
  await setup({ ...options, agentLog: { approvalEvents: true } });
});
