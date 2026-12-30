'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DIR, T0, added, eventStreams, host, load, needsBinary, pluginSetup, settle, tmp } = require('./opencode-host.cjs');

const call = (id, extra = {}) => ({ sessionID: 'child', agent: 'oathbound-smith', messageID: 'm', id, tool: 'shell', input: { command: 'x' }, codemode: false, ...extra });
const done = (event, content = 'same', metadata) => ({ ...event, status: 'completed', result: { content, metadata } });

async function monitor(t, sessions = { child: { agent: 'oathbound-smith', parentID: 'parent' } }) {
  const { createMonitor } = await load('monitor.js');
  const h = host({ sessions });
  h.ctx.location.directory = `${DIR}-${t.name}`;
  for (const info of Object.values(sessions)) info.location ??= { directory: h.ctx.location.directory };
  const dog = createMonitor({ ctx: h.ctx, log: h.log, now: h.now, timers: h.timers, warn: () => {}, options: { repeats: 3, callSeconds: 600, idleSeconds: 300, jobSeconds: 3600, checkSeconds: 30 } });
  const start = async (id = 'child') => { dog.handle({ type: 'session.execution.started', data: { sessionID: id } }); await settle(); };
  const advance = async (seconds) => { h.clock.at += seconds * 1000; dog.check(); await settle(); };
  const run = (event, content) => { dog.before(event); dog.after(done(event, content)); };
  return { ...h, dog, start, advance, run };
}

test('monitor refuses the fourth identical call with an identical result, and only that', async (t) => {
  const m = await monitor(t);
  for (const id of ['1', '2', '3']) m.run(call(id));
  assert.throws(() => m.dog.before(call('4')), /3 times in a row/);
  assert.doesNotThrow(() => m.dog.before(call('5', { input: { command: 'y' } })));
  assert.equal(m.logged.filter((e) => e.kind === 'loop-refused').length, 1);
  assert.equal(JSON.stringify(m.logged).includes('"x"'), false);
});

test('monitor resets the loop count when the output changes', async (t) => {
  const m = await monitor(t);
  for (const [id, output] of [['1', 'a'], ['2', 'a'], ['3', 'b'], ['4', 'b']]) m.run(call(id), output);
  m.run(call('5'), 'b');
  assert.throws(() => m.dog.before(call('6')), /3 times/);
});

test('monitor ignores agents outside oathbound', async (t) => {
  const m = await monitor(t, { child: { agent: 'general', parentID: 'parent' } });
  await m.start();
  for (const id of ['1', '2', '3', '4']) m.run(call(id, { agent: 'general' }));
  m.dog.before(call('5', { agent: 'general' }));
  await m.advance(10_000);
  assert.equal(m.sent.length, 0);
  assert.equal(m.intervals.size, 0);
});

test('monitor alerts the parent once about a hung call, with no model call while healthy', async (t) => {
  const m = await monitor(t);
  await m.start();
  m.dog.before(call('1'));
  await m.advance(600);
  assert.equal(m.sent.length, 0);
  await m.advance(1);
  await m.advance(600);
  assert.equal(m.sent.length, 1);
  assert.equal(m.sent[0].sessionID, 'parent');
  assert.match(m.sent[0].text, /may be stuck.*shell/);
  assert.deepEqual(m.logged.filter((e) => e.kind === 'alert').map((e) => e.reason), ['call']);
});

test('monitor does not alert while a permission or a form is pending', async (t) => {
  const m = await monitor(t);
  await m.start();
  m.dog.before(call('1'));
  m.dog.handle({ type: 'permission.asked', data: { sessionID: 'child', id: 'p' } });
  await m.advance(5000);
  assert.equal(m.sent.length, 0);
  m.dog.handle({ type: 'permission.replied', data: { sessionID: 'child', requestID: 'p' } });
  m.dog.handle({ type: 'form.created', data: { form: { id: 'f', sessionID: 'child' } } });
  await m.advance(5000);
  assert.equal(m.sent.length, 0);
});

test('monitor gives a background job its own longer limit', async (t) => {
  const m = await monitor(t);
  await m.start();
  const event = call('1');
  m.dog.before(event);
  m.dog.after(done(event, 'bg', { status: 'running', shellID: 'sh1' }));
  m.dog.handle({ type: 'session.execution.succeeded', data: { sessionID: 'child' } });
  await m.advance(3600);
  assert.equal(m.sent.length, 0);
  await m.advance(1);
  await m.advance(100);
  assert.equal(m.sent.length, 1);
  assert.match(m.sent[0].text, /background command sh1/);
  m.dog.handle({ type: 'shell.exited', data: { id: 'sh1' } });
  assert.equal(m.intervals.size, 0);
});

test('monitor drops deleted sessions and stops its timer on cleanup', async (t) => {
  const m = await monitor(t);
  const stop = m.dog.listen();
  await m.start();
  assert.equal(m.intervals.size, 1);
  m.dog.handle({ type: 'session.deleted', data: { sessionID: 'child' } });
  assert.equal(m.intervals.size, 0);
  await m.start();
  stop();
  assert.equal(m.intervals.size, 0);
});

test('the agent log stays bounded and never throws', async (t) => {
  const { createAgentLog } = await load('agent-log.js');
  const dir = tmp(t);
  const file = path.join(dir, 'state', 'log.jsonl');
  const log = createAgentLog({ file, maxBytes: 400, now: () => T0, warn: () => {} });
  for (let i = 0; i < 50; i++) log({ kind: 'step', session: 's', size: i });
  const files = fs.readdirSync(path.dirname(file)).sort();
  assert.deepEqual(files, ['log.jsonl', 'log.jsonl.1']);
  for (const name of files) assert.ok(fs.statSync(path.join(dir, 'state', name)).size <= 400);
  fs.writeFileSync(path.join(dir, 'blocked'), '');
  assert.doesNotThrow(() => createAgentLog({ file: path.join(dir, 'blocked', 'x'), maxBytes: 400, warn: () => {} })({ kind: 'step' }));
});

test('monitor settings fall back to the defaults with a warning and can turn it off', async () => {
  const { readMonitorSettings } = await load('monitor.js');
  const { openAgentLog } = await load('agent-log.js');
  const warnings = [];
  const warn = (text) => warnings.push(text);
  const defaults = readMonitorSettings(undefined, warn);
  assert.deepEqual(defaults, { repeats: 3, callSeconds: 600, idleSeconds: 300, jobSeconds: 3600, checkSeconds: 30 });
  assert.equal(warnings.length, 0);
  assert.deepEqual(readMonitorSettings({ monitor: { repeats: 0, callSeconds: '5', idleSeconds: 7, typo: 1 } }, warn), { ...defaults, idleSeconds: 7 });
  assert.equal(warnings.length, 3);
  assert.deepEqual(readMonitorSettings({ monitor: 'on' }, warn), defaults);
  assert.equal(readMonitorSettings({ monitor: false }, warn), null);
  assert.equal(warnings.length, 4);
  openAgentLog({ agentLog: { maxKilobytes: -1 } }, { warn });
  assert.equal(warnings.length, 5);
});

test('setup registers the monitor hooks only when it is on, and returns a cleanup', needsBinary, async (t) => {
  const register = await pluginSetup(t);
  const off = await register({ monitor: false });
  const on = await register({});
  assert.deepEqual(added(off, on), ['tool.execute.after', 'tool.execute.before']);
  const routed = await register({ routes: { cheap: { model: 'a/b', use: 'x' } } });
  assert.deepEqual(added(on, routed), ['tool.execute.after', 'tool.execute.before']);
});

test('monitor alerts once about a running session with no activity', async (t) => {
  const m = await monitor(t);
  await m.start();
  await m.advance(300);
  assert.equal(m.sent.length, 0);
  await m.advance(1);
  await m.advance(600);
  assert.equal(m.sent.length, 1);
  assert.match(m.sent[0].text, /no activity/);
});

// Server events of one call, in the order OpenCode publishes them; a refused call gets no hook after the refusal.
const eventData = (id, extra = {}) => ({ sessionID: 'child', assistantMessageID: 'm', id, ...extra });
const called = (m, id, input = { command: 'x' }) => {
  m.dog.handle({ type: 'session.tool.input.started', data: eventData(id, { name: 'shell' }) });
  m.dog.handle({ type: 'session.tool.called', data: eventData(id, { input }) });
};
const failed = (m, id, message = 'refused') => m.dog.handle({ type: 'session.tool.failed', data: eventData(id, { error: { message } }) });
const reasons = (m) => m.logged.filter((e) => e.kind === 'alert').map((e) => e.reason);

test('monitor alerts once when earlier hooks keep refusing the same call', async (t) => {
  const m = await monitor(t);
  await m.start();
  for (const id of ['1', '2', '3']) { called(m, id); failed(m, id); }
  await settle();
  assert.equal(m.sent.length, 0);
  for (const id of ['4', '5', '6']) { called(m, id); failed(m, id); }
  await settle();
  assert.deepEqual(reasons(m), ['loop']);
  assert.match(m.sent[0].text, /"shell" has been refused 4 times/);
});

test('monitor counts a call seen by both a hook and an event once', async (t) => {
  const m = await monitor(t);
  await m.start();
  for (const id of ['1', '2', '3']) {
    called(m, id);
    const event = call(id);
    m.dog.before(event);
    m.dog.after({ ...event, status: 'error', error: { message: 'boom' } });
    failed(m, id, 'boom');
  }
  await settle();
  assert.equal(m.sent.length, 0);
  assert.throws(() => m.dog.before(call('4')), /3 times/);
});

test('monitor alerts once when the child repeats a call it refused', async (t) => {
  const m = await monitor(t);
  await m.start();
  for (const id of ['1', '2', '3']) m.run(call(id));
  const refuse = (id) => {
    called(m, id);
    assert.throws(() => m.dog.before(call(id)), /3 times/);
    failed(m, id, 'Oathbound');
  };
  refuse('4');
  await settle();
  assert.equal(m.sent.length, 0);
  refuse('5');
  refuse('6');
  await settle();
  assert.deepEqual(reasons(m), ['loop']);
});

test('monitor clears a pending call when a later plugin refuses it', async (t) => {
  const m = await monitor(t);
  await m.start();
  called(m, '1');
  m.dog.before(call('1'));
  failed(m, '1');
  await m.advance(601);
  assert.deepEqual(reasons(m), ['idle']);
});

test('monitor counts idleness from the end of an announced rate-limit wait', async (t) => {
  const m = await monitor(t);
  await m.start();
  m.dog.handle({ type: 'session.retry.scheduled', data: { sessionID: 'child', at: T0 + 900_000 } });
  m.dog.handle({ type: 'session.usage.updated', data: { sessionID: 'child' } });
  await m.advance(1200);
  assert.equal(m.sent.length, 0);
  await m.advance(1);
  assert.deepEqual(reasons(m), ['idle']);
});

test('monitor reports background jobs together and caps the alerts per session', async (t) => {
  const m = await monitor(t);
  await m.start();
  const job = (id) => {
    const event = call(id, { input: { command: id } });
    m.dog.before(event);
    m.dog.after(done(event, id, { status: 'running', shellID: `sh${id}` }));
  };
  for (const id of ['1', '2', '3']) job(id);
  m.dog.handle({ type: 'session.execution.succeeded', data: { sessionID: 'child' } });
  await m.advance(3601);
  await m.advance(30);
  assert.equal(m.sent.length, 1);
  assert.match(m.sent[0].text, /3 background commands .*sh1, sh2, sh3/);
  await m.start();
  for (const id of ['4', '5', '6', '7']) {
    job(id);
    await m.advance(3601);
  }
  const jobs = m.sent.filter((s) => s.text.includes('background command'));
  assert.equal(jobs.length, 3);
  assert.doesNotMatch(jobs[1].text, /sh1/);
});

test('a reload keeps in-flight calls and background jobs', async (t) => {
  const m = await monitor(t);
  const stop = m.dog.listen();
  await m.start();
  const event = call('1', { input: { command: 'bg' } });
  m.dog.before(event);
  m.dog.after(done(event, 'bg', { status: 'running', shellID: 'sh1' }));
  m.dog.before(call('2'));
  stop();
  const { createMonitor } = await load('monitor.js');
  const next = createMonitor({ ctx: m.ctx, log: m.log, now: m.now, timers: m.timers, warn: () => {}, options: { repeats: 3, callSeconds: 600, idleSeconds: 300, jobSeconds: 3600, checkSeconds: 30 } });
  const stopNext = next.listen();
  assert.equal(m.intervals.size, 1);
  m.clock.at += 3_601_000;
  next.check();
  await settle();
  assert.deepEqual(reasons(m).sort(), ['call', 'job']);
  stopNext();
});

const timed = {
  'node --test': (i) => `✔ no discount (${i}.833ms)\nℹ pass 3\nℹ duration_ms ${1700 + i}.5317`,
  vitest: (i) => `Start at  12:34:0${i}\nDuration  1.${i}3s (transform ${i}0ms, tests 950µs)`,
  jest: (i) => `Tests: 3 passed\nTime:        ${i}.345 s\n{"duration": ${i}.3} 2026-12-29T10:00:0${i}.123Z`,
  cargo: (i) => `test result: ok. 3 passed; finished in 0.0${i}s\nFinished in ${i}m ${i}3s, duration_ms: ${i}.5`,
};

for (const [style, output] of Object.entries(timed)) {
  test(`monitor refuses a repeated ${style} run whose output differs only in times`, async (t) => {
    const m = await monitor(t);
    for (const i of [1, 2, 3]) m.run(call(String(i)), [{ type: 'text', text: output(i) }]);
    assert.throws(() => m.dog.before(call('4')), /3 times in a row/);
  });
}

test('monitor still tells apart outcomes that differ in other numbers', async (t) => {
  const outputs = {
    count: (i) => `pass ${i}, fail 0 (5ms)`,
    percent: (i) => `progress ${i}2.5% in 5s`,
    line: (i) => `at cart.js:${i}2:5 (5ms)`,
    size: (i) => `bundle ${i}2 MB, port 300${i}`,
  };
  for (const [name, output] of Object.entries(outputs)) {
    const m = await monitor(t);
    await m.start();
    for (const i of [1, 2, 3, 4]) assert.doesNotThrow(() => m.run(call(`${name}${i}`), output(i)), name);
    m.dog.handle({ type: 'session.execution.succeeded', data: { sessionID: 'child' } });
  }
});

test('monitor masks times in refused calls seen only by events', async (t) => {
  const m = await monitor(t);
  await m.start();
  for (const i of [1, 2, 3, 4]) {
    const id = String(i);
    m.dog.handle({ type: 'session.tool.input.started', data: { sessionID: 'child', assistantMessageID: 'm', id, name: 'shell' } });
    m.dog.handle({ type: 'session.tool.called', data: { sessionID: 'child', assistantMessageID: 'm', id, input: { command: 'x' } } });
    failed(m, id, `refused after ${i}.5ms`);
  }
  await settle();
  assert.equal(m.sent.length, 1);
});

test('monitor masks a large output in linear time', async (t) => {
  const m = await monitor(t);
  const big = ['1', '1.', '1s ', '1m', '12:', 'duration ', '2026-01-01T'].map((s) => s.repeat(Math.ceil(1_048_576 / s.length)));
  const from = performance.now();
  big.forEach((text, i) => m.run(call(String(i)), text));
  // A quadratic pattern takes minutes on this input; the wide margin keeps a busy machine from failing the test.
  assert.ok(performance.now() - from < 30_000);
});

// Breaks the event stream and lets the monitor subscribe again.
async function gap(m, streams) {
  streams.at(-1).fail();
  await settle();
  m.elapse();
  await settle();
}

test('monitor keeps following events after a failure and reports nothing after stopping', async (t) => {
  const m = await monitor(t);
  const streams = eventStreams(m.ctx);
  const { createMonitor } = await load('monitor.js');
  const warnings = [];
  const dog = createMonitor({ ctx: m.ctx, now: m.now, timers: m.timers, warn: (text) => warnings.push(text), options: { repeats: 3, callSeconds: 600, idleSeconds: 300, jobSeconds: 3600, checkSeconds: 30 } });
  const stop = dog.listen();
  await gap(m, streams);
  assert.equal(streams.length, 2);
  streams[1].push({ type: 'session.execution.started', data: { sessionID: 'child' } });
  await settle();
  assert.equal(m.intervals.size, 1);
  stop();
  await settle();
  assert.equal(streams[1].signal.aborted, true);
  assert.equal(m.timeouts.size, 0);
  assert.deepEqual(warnings, ['Oathbound monitor: following events failed (stream broke).']);
});

test('after a gap the monitor raises no alert or refusal from earlier state, and watches again', async (t) => {
  const m = await monitor(t);
  const streams = eventStreams(m.ctx);
  const stop = m.dog.listen();
  await m.start();
  for (const id of ['1', '2', '3']) m.run(call(id));
  const event = call('4', { input: { command: 'bg' } });
  m.dog.before(event);
  m.dog.after(done(event, 'bg', { status: 'running', shellID: 'sh1' }));
  for (const id of ['5', '6', '7']) m.run(call(id));
  m.dog.before(call('8', { input: { command: 'hung' } }));
  await gap(m, streams);
  assert.equal(m.intervals.size, 0);
  await m.advance(10_000);
  assert.equal(m.sent.length, 0);
  assert.doesNotThrow(() => m.dog.before(call('9')));
  await settle();
  assert.equal(m.intervals.size, 1);
  await m.advance(601);
  assert.deepEqual(reasons(m), ['call']);
  await gap(m, streams);
  await m.start();
  await m.advance(301);
  assert.deepEqual(reasons(m), ['call', 'idle']);
  stop();
});
