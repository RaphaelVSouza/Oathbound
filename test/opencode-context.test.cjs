'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { convertAgent } = require('../tools/opencode-package.cjs');
const { T0, added, eventStreams, host, load, needsBinary, pluginSetup, settle } = require('./opencode-host.cjs');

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
  assert.match(notice.text, /exact standalone line HANDOFF/);
  assert.match(notice.text, /STATUS: PARTIAL.*GAPS/);
  assert.equal(notice.metadata.source, 'oathbound-context');
});

test('the limit is the smaller of the absolute value and 60% of the window', async () => {
  const at = async (size, options, models) => (await (await rules({ messages: [assistant(size)], models, options })).step()).length;
  assert.equal(await at(60_000, {}, [model(100_000)]), 1);
  assert.equal(await at(59_999, {}, [model(100_000)]), 0);
  assert.equal(await at(150_000, {}, [model(1_000_000, { modelID: 'claude-haiku-5-5' })]), 1);
  assert.equal(await at(149_999, {}, [model(1_000_000, { modelID: 'claude-haiku-5-5' })]), 0);
  assert.equal(await at(5_000, { modelLimits: { 'p/m': 5_000 } }, [model(1_000_000)]), 1);
});

// The limit named in the notice for a model, or null when a size of 199999 raises none.
async function limitOf({ providerID = 'p', id = 'm', modelID, window = 1_000_000, options = {}, listed = true }) {
  const messages = [assistant(199_999, { model: { providerID, id } })];
  const models = listed ? [model(window, { providerID, id, modelID: modelID ?? id })] : [];
  const [notice] = await (await rules({ messages, models, options: { noticeTokens: 190_000, windowShare: 1, ...options } })).step();
  return notice ? Number(/limit (\d+)/.exec(notice.text)[1]) : null;
}

test('without configuration a Haiku model gets noticeTokens, capped by the window', async () => {
  assert.equal(await limitOf({ providerID: 'other', id: 'claude-haiku-5-6' }), 190_000);
  assert.equal(await limitOf({ providerID: 'claude-agent', id: 'haiku', listed: false }), 190_000);
  assert.equal(await limitOf({ id: 'haiku', window: 40_000 }), 40_000);
  assert.equal(await limitOf({ id: 'haiku', window: 40_000, options: { modelLimits: { '*haiku*': 60_000 } } }), 40_000);
});

test('model limit patterns: exact key first, then the most specific pattern, then config order', async () => {
  const of = (modelLimits, extra = {}) => limitOf({ id: 'claude-haiku-5-6', ...extra, options: { modelLimits } });
  assert.equal(await of({ '*haiku*': 120_000 }), 120_000);
  assert.equal(await of({ '*HAIKU*': 195_000 }), 195_000);
  assert.equal(await of({ '*haiku-5*': 30_000, 'p/claude-haiku-5-6': 40_000 }), 40_000);
  assert.equal(await of({ '*haiku*': 30_000, 'p/*haiku-5*': 40_000, '*haiku-5*': 50_000 }), 40_000);
  assert.equal(await of({ '*-haiku*': 40_000, '*claude*': 30_000 }), 40_000);
  assert.equal(await of({ '*claude*': 30_000, '*-haiku*': 40_000 }), 30_000);
  assert.equal(await of({ 'p/fast': 40_000, 'p/claude-haiku-5-6': 50_000 }, { id: 'fast', modelID: 'claude-haiku-5-6' }), 40_000);
  assert.equal(await of({ 'p/*': 40_000, '*claude-haiku*': 50_000 }, { id: 'fast', modelID: 'claude-haiku-5-6' }), 50_000);
});

test('model limit patterns span /, take other characters literally and may match nothing', async () => {
  const of = (modelLimits, ref) => limitOf({ ...ref, options: { modelLimits } });
  const flash = { providerID: 'deepseek', id: 'v4/DeepSeek-Flash' };
  assert.equal(await of({ 'deepseek/*flash*': 40_000 }, flash), 40_000);
  assert.equal(await of({ 'deepseek/*pro*': 40_000 }, flash), 190_000);
  assert.equal(await of({ '*seek/v4': 40_000 }, flash), 190_000);
  assert.equal(await of({ 'p/m*m': 40_000 }, {}), 190_000);
  assert.equal(await of({ '*gpt-5.6*': 40_000 }, { id: 'gpt-5-6' }), 190_000);
  assert.equal(await of({ '*gpt-5.6*': 40_000 }, { id: 'gpt-5.6' }), 40_000);
  assert.equal(await of({ '*(a+)?[b]*': 40_000 }, { id: 'x(a+)?[b]' }), 40_000);
});

test('a many-star pattern that cannot match is fast', async () => {
  const started = performance.now();
  assert.equal(await limitOf({ id: 'a'.repeat(200), options: { modelLimits: { [`${'*a'.repeat(40)}*b`]: 40_000 } } }), 190_000);
  assert.ok(performance.now() - started < 1000);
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

const NOTICE = { type: 'synthetic', metadata: { source: 'oathbound-context' } };
const reply = (text, total = 1_000) => assistant(total, { content: [{ type: 'text', text }] });

test('a follow-up to a child that handed off is refused, however small and warm', async () => {
  const r = await rules({ messages: [NOTICE, reply('HANDOFF\ndone: SECRET_CONTENT'), assistant(1_000)] });
  await assert.rejects(r.followUp(), /already handed off.*new oathbound-smith \(omit sessionID\).*HANDOFF report.*verify against the code/s);
  assert.deepEqual(r.logged, [{ kind: 'handoff-refused', session: 'child', parent: 'parent', agent: 'oathbound-smith', size: 1_000 }]);
  await r.followUp({ sessionID: 'child' }, 'someone-else');
});

test('a follow-up is accepted unless the child answered the live notice with HANDOFF', async () => {
  const accepted = async (messages, session) => (await rules({ messages, session })).followUp();
  await accepted([NOTICE, reply('all done')]);
  await accepted([reply('HANDOFF')]);
  await accepted([reply('HANDOFF'), NOTICE]);
  await accepted([NOTICE, reply('HANDOFF'), reply('all done')]);
  await accepted([NOTICE, reply('HANDOFF'), { type: 'compaction', status: 'completed' }]);
  await accepted([NOTICE, { type: 'compaction', status: 'completed' }, reply('HANDOFF')]);
  await accepted([NOTICE, reply('HANDOFF')], { ...CHILD, time: { busy: T0 + 5, idle: T0 } });
  await accepted([NOTICE, reply('HANDOFF')], { agent: 'general', parentID: 'parent' });
});

test('a noticed child that finished normally is still refused only as stale', async () => {
  const r = await rules({ messages: [NOTICE, reply('all done', 120_000)] });
  await r.followUp();
  r.clock.at = T0 + 3_600_000;
  await assert.rejects(r.followUp(), /prompt cache has expired/);
  assert.equal(r.logged.at(-1).kind, 'stale-refused');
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
  messages.push({ type: 'synthetic', ...notice }, assistant(201_000), {
    type: 'assistant', content: [{ type: 'text', text: '\r\nHANDOFF\r\ndone: SECRET_CONTENT' }],
  });
  r.context.handle({ type: 'session.step.started', data: { sessionID: 'child', agent: 'oathbound-smith', model: { providerID: 'p', id: 'm' } } });
  r.context.handle({ type: 'session.step.ended', data: { sessionID: 'child', tokens: assistant(201_000).tokens } });
  await settle();
  await assert.rejects(r.followUp(), /already handed off/);
  assert.equal(r.logged.pop().kind, 'handoff-refused');
  r.context.handle({ type: 'session.execution.succeeded', data: { sessionID: 'child' } });
  await settle();
  assert.deepEqual(r.logged.map((e) => e.kind).sort(), ['handoff', 'notice', 'step']);
  assert.equal(r.logged.find((e) => e.kind === 'step').size, 201_000);
  assert.equal(JSON.stringify(r.logged).includes('SECRET'), false);
});

test('ordinary replies neither log a handoff nor block follow-up', async () => {
  for (const text of ['Discussed HANDOFF', 'Done\nHANDOFF', '# HANDOFF', 'HANDOFF: details', ' HANDOFF']) {
    const messages = [assistant(160_000)];
    const r = await rules({ messages });
    const [notice] = await r.step();
    messages.push({ type: 'synthetic', ...notice }, reply(text), assistant(165_000, {
      content: [{ type: 'text', text: ' \n' }],
    }));
    r.context.handle({ type: 'session.execution.succeeded', data: { sessionID: 'child' } });
    await settle();
    await r.followUp();
    assert.deepEqual(r.logged.map((entry) => entry.kind), ['notice', 'notice-finished'], text);
  }
});

test('a handoff marker is ignored after compaction clears its notice', async () => {
  const messages = [assistant(160_000)];
  const r = await rules({ messages });
  const [notice] = await r.step();
  messages.push({ type: 'synthetic', ...notice }, { type: 'compaction', status: 'completed' }, reply('HANDOFF'));
  r.context.handle({ type: 'session.execution.succeeded', data: { sessionID: 'child' } });
  await settle();
  await r.followUp();
  assert.deepEqual(r.logged.map((entry) => entry.kind), ['notice', 'notice-finished']);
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

test('all eight roles get one handoff format on OpenCode only', () => {
  for (const name of ['smith', 'scribe', 'assayer', 'breaker', 'sentinel', 'witness', 'scout', 'scholar']) {
    const raw = fs.readFileSync(path.join(ROOT, 'claude', 'agents', `${name}.md`), 'utf8');
    const { markdown } = convertAgent(raw, `${name}.md`);
    assert.equal(markdown.match(/^## Handoff$/gm)?.length, 1, name);
    assert.match(markdown, /exact standalone line `HANDOFF`/);
    assert.match(markdown, /`STATUS: PARTIAL`.*`GAPS`/);
    assert.match(markdown, /receipt has a `COVERAGE` field, report `partial`/);
    assert.doesNotMatch(markdown.split('---\n')[1], /^(?:steps|maxSteps):/m);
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

const settingsOf = async () => (await load('context.js')).readContextSettings({}, () => {});
const started = (model = 'm') => ({ type: 'session.step.started', data: { sessionID: 'child', agent: 'oathbound-smith', model: { providerID: 'p', id: model } } });
const ended = () => ({ type: 'session.step.ended', data: { sessionID: 'child', tokens: assistant(1_000).tokens } });

test('a failed session read is retried on the next step, also after the entry was copied', async () => {
  const { createContextRules } = await load('context.js');
  const h = host({ sessions: { child: CHILD } });
  const get = h.ctx.session.get;
  const reads = [];
  h.ctx.session.get = (input) => new Promise((resolve, reject) => reads.push({ fail: () => reject(new Error('boom')), answer: () => resolve(get(input)) }));
  const warnings = [];
  const context = createContextRules({ ctx: h.ctx, options: await settingsOf(), log: h.log, warn: (text) => warnings.push(text) });
  context.handle(started());
  context.handle(ended());
  context.handle(started());
  reads[0].fail();
  await settle();
  assert.equal(warnings.length, 1);
  context.handle(ended());
  assert.equal(reads.length, 2);
  reads[1].answer();
  await settle();
  assert.deepEqual(h.logged.map((e) => e.kind), ['step']);
});

// A child above 60% of a 100k window: a notice shows that the model was found in the list.
async function listing(list) {
  const r = await rules({ messages: [assistant(60_000)] });
  let calls = 0;
  r.ctx.model.list = async () => list(++calls);
  return { ...r, calls: () => calls };
}

test('the model list is read again for a missing model at most once every 5 minutes', async () => {
  const r = await listing(() => ({ data: [] }));
  await r.step();
  r.clock.at += 299_999;
  await r.step();
  assert.equal(r.calls(), 1);
  r.clock.at += 1;
  await r.step();
  assert.equal(r.calls(), 2);
});

test('concurrent steps share one model list read', async () => {
  let answer;
  const r = await listing(() => new Promise((resolve) => { answer = resolve; }));
  const steps = [r.step(), r.step()];
  await settle();
  assert.equal(r.calls(), 1);
  answer({ data: [model(100_000)] });
  assert.deepEqual((await Promise.all(steps)).map((notices) => notices.length), [1, 1]);
});

test('a failed model list read keeps the earlier list', async () => {
  const r = await listing((call) => {
    if (call > 1) throw new Error('boom');
    return { data: [model(100_000)] };
  });
  assert.equal((await r.step()).length, 1);
  r.contexts.child = [assistant(60_000, { model: { providerID: 'p', id: 'other' } })];
  r.clock.at += 300_000;
  assert.deepEqual(await r.step(), []);
  assert.equal(r.calls(), 2);
  r.contexts.child = [assistant(60_000)];
  assert.equal((await r.step()).length, 1);
});

test('a model list read that never answers holds neither later steps nor later refreshes', async () => {
  const { createContextRules } = await load('context.js');
  const h = host({ sessions: { child: CHILD }, contexts: { child: [assistant(150_000)] } });
  let calls = 0;
  h.ctx.model.list = () => (++calls === 1 ? new Promise(() => {}) : Promise.resolve({ data: [] }));
  const context = createContextRules({ ctx: h.ctx, options: await settingsOf(), now: h.now, timers: h.timers, warn: () => {} });
  const step = () => { const event = { sessionID: 'child', messages: [] }; return { event, done: context.step(event) }; };
  const first = step();
  await settle();
  h.elapse();
  await first.done;
  const second = step();
  await settle();
  assert.equal(second.event.messages.length, 1);
  assert.equal(calls, 1);
  h.clock.at += 300_000;
  await step().done;
  assert.equal(calls, 2);
});

test('the context rules keep following events after a failure and forget steps started before the gap', async () => {
  const { createContextRules } = await load('context.js');
  const h = host({ sessions: { child: CHILD } });
  const streams = eventStreams(h.ctx);
  const warnings = [];
  const context = createContextRules({ ctx: h.ctx, options: await settingsOf(), log: h.log, timers: h.timers, warn: (text) => warnings.push(text) });
  const stop = context.listen();
  streams[0].push(started('before-gap'));
  streams[0].fail();
  await settle();
  h.elapse();
  await settle();
  assert.equal(streams.length, 2);
  streams[1].push(ended());
  await settle();
  assert.deepEqual(h.logged, []);
  streams[1].push(started());
  streams[1].push(ended());
  await settle();
  assert.deepEqual(h.logged.map((e) => e.model), ['p/m']);
  stop();
  await settle();
  assert.equal(streams[1].signal.aborted, true);
  assert.equal(h.timeouts.size, 0);
  assert.deepEqual(warnings, ['Oathbound context rules: following events failed (stream broke).']);
});
