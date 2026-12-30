'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { summarize, format } = require('../tools/usage-report.cjs');

function database() {
  const db = new DatabaseSync(':memory:');
  db.exec(`create table session_v2 (id text, parent_id text, agent text, time_created integer);
    create table session_message (session_id text, type text, data text, time_created integer);
    create table session_part (session_id text, type text, data text, time_created integer);`);
  const session = db.prepare('insert into session_v2 values (?, ?, ?, ?)');
  const message = db.prepare("insert into session_message values (?, 'assistant', ?, ?)");
  const part = db.prepare("insert into session_part values (?, 'tool', ?, 2000)");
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

test('groups weighted tokens by role and counts only refused calls of Oathbound roles, within the window', () => {
  const report = summarize(database(), { since: 1000 });
  assert.equal(report.sessions, 3);
  assert.equal(report.subagents, 1);
  assert.equal(report.total.weighted, 150_000 + 50 + 100 + 100 + 50 + 100);
  assert.deepEqual(report.roles.map((r) => [r.name, r.weighted]), [['main', 150_150], ['oathbound-assayer', 250]]);
  assert.equal(report.largeContextShare, 150_050 / 150_400);
  assert.deepEqual(report.refusals, { 'oathbound-assayer shell': 1 });
  assert.match(format(report), /oathbound-assayer shell: 1/);
});
