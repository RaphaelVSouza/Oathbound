'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { convertAgent } = require('../tools/opencode-package.cjs');
const { T0, added, host, load, needsBinary, pluginSetup, settle } = require('./opencode-host.cjs');

const ROOT = path.resolve(__dirname, '..');

const assistant = (total, extra = {}) => ({
  type: 'assistant', id: 'a', model: { providerID: 'p', id: 'm' }, content: [],
  tokens: { input: total - 4, output: 1, reasoning: 1, cache: { read: 1, write: 1 } },
  time: { created: T0 - 20, streamed: T0 - 10, completed: T0 }, ...extra,
});
const model = (context, extra = {}) => ({ providerID: 'p', id: 'm', modelID: 'm', limit: { context }, ...extra });
const CHILD = { agent: 'oathbound-smith', parentID: 'parent' };

async function rules({ messages = [], models = [model(1_000_000)], session = CHILD, options = {} } = {}) {
  const { createContextRules, readContextSettings } = await load('context.js');
  const h = host({ sessions: { child: session }, contexts: { child: messages }, models });
  const settings = readContextSettings({ contextRules: options }, () => {});
  const context = createContextRules({ ctx: h.ctx, options: settings, log: h.log, now: h.now, warn: () => {} });
  const step = async () => { const event = { sessionID: 'child', first: false, messages: [] }; await context.step(event); return event.messages; };
  const followUp = (input = { sessionID: 'child' }, parent = 'parent') => context.before({ tool: 'subagent', sessionID: parent, input: { agent: 'oathbound-smith', prompt: 'p', ...input } });
  return { ...h, context, step, followUp };
}

test('the handoff notice comes at the limit, not below it', async () => {
  assert.deepEqual(await (await rules({ messages: [assistant(149_999)] })).step(), []);
  const [notice] = await (await rules({ messages: [assistant(150_000)] })).step();
  assert.match(notice.text, /HANDOFF/);
  assert.equal(notice.metadata.source, 'oathbound-context');
});

test('the limit is the smaller of the absolute value and 60% of the window', async () => {
  const at = async (size, options, models) => (await (await rules({ messages: [assistant(size)], models, options })).step()).length;
  assert.equal(await at(60_000, {}, [model(100_000)]), 1);
  assert.equal(await at(59_999, {}, [model(100_000)]), 0);
  assert.equal(await at(80_000, {}, [model(1_000_000, { modelID: 'claude-haiku-5-5' })]), 1);
  assert.equal(await at(79_999, {}, [model(1_000_000, { modelID: 'claude-haiku-5-5' })]), 0);
  assert.equal(await at(100_000, {}, [model(1_000_000, { modelID: 'claude-haiku-4-5' })]), 0);
  assert.equal(await at(5_000, { modelLimits: { 'p/m': 5_000 } }, [model(1_000_000)]), 1);
});

test('one notice per growth, again after a compaction', async () => {
  const messages = [assistant(160_000)];
  const r = await rules({ messages });
  const first = await r.step();
  messages.push({ type: 'synthetic', ...first[0] }, assistant(170_000));
  assert.deepEqual(await r.step(), []);
  messages.push({ type: 'compaction', status: 'completed' });
  assert.deepEqual(await r.step(), []);
  messages.push(assistant(155_000));
  assert.equal((await r.step()).length, 1);
});

test('the notice goes only to oathbound subagents, and a failing host does not break the step', async () => {
  for (const session of [{ agent: 'oathbound-smith' }, { agent: 'general', parentID: 'parent' }]) {
    assert.deepEqual(await (await rules({ messages: [assistant(200_000)], session })).step(), []);
  }
  const r = await rules({ messages: [assistant(200_000)] });
  r.ctx.session.context = async () => { throw new Error('boom'); };
  assert.deepEqual(await r.step(), []);
  await r.followUp();
});

test('a follow-up to a large child with an expired cache is refused', async () => {
  const r = await rules({ messages: [assistant(100_001)] });
  await r.followUp();
  r.clock.at = T0 - 10 + 300_000;
  await r.followUp();
  r.clock.at += 1;
  await assert.rejects(r.followUp(), /start a new oathbound-smith.*last report/s);
  assert.equal(r.logged.filter((e) => e.kind === 'stale-refused').length, 1);
  await r.followUp({ sessionID: undefined });
  await r.followUp({ sessionID: 'child' }, 'someone-else');
});

test('a follow-up is accepted when the child is small, compacted or running', async () => {
  const late = async (args) => { const r = await rules(args); r.clock.at += 3_600_000; await r.followUp(); };
  await late({ messages: [assistant(100_000)] });
  await late({ messages: [assistant(200_000), { type: 'compaction', status: 'completed' }] });
  await late({ messages: [assistant(200_000)], session: { ...CHILD, time: { busy: T0 + 5, idle: T0 } } });
});

test('the cache lifetime can be set per provider', async () => {
  const r = await rules({ messages: [assistant(120_000)], options: { providerCacheSeconds: { p: 3600 } } });
  r.clock.at = T0 + 600_000;
  await r.followUp();
  r.clock.at = T0 + 3_600_001;
  await assert.rejects(r.followUp(), /expired/);
});

test('token use and a handoff are logged without content', async () => {
  const messages = [assistant(200_000)];
  const r = await rules({ messages });
  const [notice] = await r.step();
  messages.push({ type: 'synthetic', ...notice }, assistant(201_000, { content: [{ type: 'text', text: 'HANDOFF\ndone: SECRET_CONTENT' }] }));
  r.context.handle({ type: 'session.step.started', data: { sessionID: 'child', agent: 'oathbound-smith', model: { providerID: 'p', id: 'm' } } });
  r.context.handle({ type: 'session.step.ended', data: { sessionID: 'child', tokens: assistant(201_000).tokens } });
  await settle();
  r.context.handle({ type: 'session.execution.succeeded', data: { sessionID: 'child' } });
  await settle();
  assert.deepEqual(r.logged.map((e) => e.kind).sort(), ['handoff', 'notice', 'step']);
  assert.equal(r.logged.find((e) => e.kind === 'step').size, 201_000);
  assert.equal(JSON.stringify(r.logged).includes('SECRET'), false);
});

test('context settings fall back to the defaults with a warning and can turn the rules off', async () => {
  const { readContextSettings } = await load('context.js');
  const warnings = [];
  const warn = (text) => warnings.push(text);
  const defaults = readContextSettings(undefined, warn);
  assert.deepEqual(defaults, { noticeTokens: 150_000, windowShare: 0.6, modelLimits: {}, staleTokens: 100_000, cacheSeconds: 300, providerCacheSeconds: {} });
  assert.equal(warnings.length, 0);
  assert.deepEqual(readContextSettings({ contextRules: 'on' }, warn), defaults);
  const maps = readContextSettings({ contextRules: { windowShare: 2, modelLimits: { 'a/b': 10, 'c/d': 'x' }, providerCacheSeconds: [] } }, warn);
  assert.deepEqual(maps, { ...defaults, modelLimits: { 'a/b': 10 } });
  assert.equal(warnings.length, 4);
  assert.equal(readContextSettings({ contextRules: false }, warn), null);
});

test('setup registers the context hooks only when they are on, and returns a cleanup', needsBinary, async (t) => {
  const register = await pluginSetup(t);
  const off = await register({ monitor: false, contextRules: false });
  const on = await register({ monitor: false });
  assert.deepEqual(added(off, on), ['session.experimental.step', 'tool.execute.before']);
});

test('editing and long-running roles get the handoff format on OpenCode only', () => {
  for (const name of ['smith', 'scribe', 'assayer', 'breaker', 'sentinel', 'witness']) {
    const raw = fs.readFileSync(path.join(ROOT, 'claude', 'agents', `${name}.md`), 'utf8');
    assert.match(convertAgent(raw, `${name}.md`).markdown, /## Handoff/, name);
    assert.doesNotMatch(raw, /## Handoff\n\nWhen you receive an Oathbound context notice/);
  }
});

test('a session read that never settles delays neither the step nor the follow-up', async () => {
  const pending = [];
  const timers = { setTimeout: (callback) => { pending.push(callback); return pending.length; }, clearTimeout: () => {} };
  const { createContextRules, readContextSettings } = await load('context.js');
  const h = host({ sessions: { child: CHILD } });
  h.ctx.session.context = () => new Promise(() => {});
  const context = createContextRules({ ctx: h.ctx, options: readContextSettings({}), timers, warn: () => {} });
  const event = { sessionID: 'child', messages: [] };
  const step = context.step(event);
  const followUp = context.before({ tool: 'subagent', sessionID: 'parent', input: { sessionID: 'child' } });
  await settle();
  assert.equal(pending.length, 2);
  for (const expire of pending) expire();
  await step;
  await followUp;
  assert.deepEqual(event.messages, []);
});

test('a step hook that fails to register costs neither the follow-up check nor the log', needsBinary, async (t) => {
  const register = await pluginSetup(t);
  const sessionHook = async (name) => { if (name === 'experimental.step') throw new Error('no such hook'); };
  t.mock.method(console, 'error', () => {});
  const off = await register({ monitor: false, contextRules: false });
  const on = await register({ monitor: false }, { sessionHook });
  assert.deepEqual(added(off, on), ['tool.execute.before']);
});
