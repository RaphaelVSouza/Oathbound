'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const vm = require('node:vm');
const { stageOpencodePackage } = require('../tools/build-plugin.cjs');
const { DIR, host, load, needsBinary, settle, tmp } = require('./opencode-host.cjs');

test('Desktop RPC scopes child status and clips history to safe fields', async () => {
  const { setupDesktop } = await load('desktop.js');
  const locations = { directory: DIR, workspaceID: 'primary' };
  const parent = { id: 'ses-parent', location: locations };
  const child = {
    id: 'ses-child', parentID: parent.id, agent: 'oathbound-scout', location: locations,
    model: { providerID: 'provider', id: 'model' }, time: { busy: 2, idle: 1 }, outcome: 'failed',
    title: `  Locate\n  code ${'x'.repeat(160)}`,
  };
  const otherChild = { ...child, id: 'ses-other', parentID: 'ses-other-parent', title: 'Other task' };
  const title = `Locate code ${'x'.repeat(108)}`;
  const { ctx } = host({ sessions: {
    [parent.id]: parent, 'ses-other-parent': parent, 'ses-remote': { location: { directory: '/remote' } },
    'ses-workspace': { location: { directory: DIR, workspaceID: 'other' } },
  } });
  ctx.location = locations;
  const published = [];
  let rpc;
  ctx.rpc = { register: async (contract, handlers) => {
    assert.equal(contract.id, 'oathbound-desktop');
    // OpenCode 2.7.0 rejects patterns in portable RPC schemas, including response schemas.
    assert.doesNotMatch(JSON.stringify(contract), /"pattern":/);
    const childSchema = contract.methods.snapshot.output.properties.children.items;
    assert.deepEqual(childSchema.properties.lastActivityAt, { type: 'integer' });
    assert.deepEqual(childSchema.required, ['id', 'agent', 'model', 'status']);
    assert.equal(childSchema.properties.title.maxLength, 120);
    rpc = handlers;
    return { events: { emit: async (...args) => published.push(args) }, dispose: async () => published.push('disposed') };
  } };
  ctx.session.list = async ({ directory, parentID, limit }) => {
    assert.equal(directory, DIR);
    assert.equal(limit, 100);
    assert.ok(['ses-parent', 'ses-other-parent'].includes(parentID));
    return { data: [
      child, otherChild, { ...child, agent: 'general' }, { ...child, location: { directory: '/remote' } },
      { ...child, id: 'ses-foreign-child', location: { directory: DIR, workspaceID: 'other' } },
    ] };
  };
  let now = 10;
  const disposers = [];
  const record = await setupDesktop(ctx, disposers, { now: () => now++ });
  record({ kind: 'alert', reason: 'idle', session: child.id, input: 'Private argument' });
  record({ kind: 'step', session: child.id, model: 'ignored' });
  record({ kind: 'guard-refused', session: otherChild.id, tool: 'shell' });
  record({ kind: 'notice', session: child.id });
  const call = { error: (type) => ({ type }) };
  const snapshot = (sessionID) => rpc.snapshot({ sessionID }, call);
  assert.deepEqual(await snapshot('ses-parent'), {
    children: [{ id: child.id, agent: child.agent, model: 'provider/model', status: 'running', lastActivityAt: 2, title }],
    timeline: [
      { sessionID: child.id, time: 12, kind: 'notice' },
      { sessionID: child.id, time: 10, kind: 'idle-stall' },
    ],
  });
  child.time = { busy: 2, idle: 3, updated: 12 };
  assert.deepEqual((await snapshot(parent.id)).children[0], {
    id: child.id, agent: child.agent, model: 'provider/model', status: 'failed', lastActivityAt: 3, title,
  });
  child.time = { updated: 12 };
  assert.ok(!Object.hasOwn((await snapshot(parent.id)).children[0], 'lastActivityAt'));
  child.time = { busy: Number.MAX_SAFE_INTEGER, idle: 2.5 };
  assert.ok(!Object.hasOwn((await snapshot(parent.id)).children[0], 'lastActivityAt'));
  assert.deepEqual(await snapshot('ses-remote'), { type: 'unavailable' });
  assert.deepEqual(await snapshot('ses-workspace'), { type: 'unavailable' });
  assert.deepEqual(await snapshot('ses-missing'), { type: 'unavailable' });
  const getSession = ctx.session.get;
  ctx.session.get = () => assert.fail('Invalid IDs must not reach session lookup');
  assert.deepEqual(await snapshot('not-a-session'), { type: 'unavailable' });
  ctx.session.get = getSession;
  await settle();
  assert.deepEqual(published, [['changed', {}]]);
  child.time = { busy: 12, idle: 3 };
  record({ kind: 'handoff', session: child.id });
  for (let i = 0; i < 260; i++) {
    record({ kind: 'alert', reason: 'loop', session: child.id });
    record({ kind: 'loop-refused', session: otherChild.id });
  }
  record({ kind: 'guard-refused', session: child.id });
  const before = (await snapshot(parent.id)).children[0];
  assert.equal(before.attention, 'handoff');
  assert.equal(before.attentionRevisions.length, 2);
  assert.ok(!(await snapshot(parent.id)).timeline.some(({ kind }) => kind === 'handoff'));
  child.time.idle = now;
  assert.equal((await snapshot(parent.id)).children[0].attention, 'handoff');
  child.time.busy = now + 1;
  assert.equal((await snapshot(parent.id)).children[0].attention, undefined);
  for (let i = 0; i < 260; i++) record({ kind: 'loop-refused', session: child.id });
  assert.equal((await snapshot(parent.id)).children[0].attention, 'loop-refused');
  child.time.idle = now;
  assert.equal((await snapshot(parent.id)).children[0].attention, undefined);
  assert.equal((await snapshot('ses-parent')).timeline.length, 30);
  assert.equal((await snapshot('ses-other-parent')).timeline.length, 0);
  assert.deepEqual(published, [['changed', {}], ['changed', {}], ['changed', {}]]);
  record({ kind: 'loop-refused', session: child.id });
  disposers[0]();
  await settle();
  assert.equal(published.at(-1), 'disposed');
  assert.equal(published.length, 4);
});

test('scope snapshots share incident revisions and distinguish new incidents at the same time', async () => {
  const { setupDesktop } = await load('desktop.js');
  const location = { directory: DIR };
  const parent = { id: 'ses-parent', location, title: 'Review changes' };
  const child = { id: 'ses-child', parentID: parent.id, location, agent: 'oathbound-scout',
    time: { busy: 5 } };
  const { ctx } = host({ sessions: { [parent.id]: parent } });
  ctx.session.list = async () => ({ data: [child] });
  let rpc;
  ctx.rpc = { register: async (_contract, handlers) => {
    rpc = handlers;
    return { events: { emit: async () => {} }, dispose: async () => {} };
  } };
  const read = async (method = 'snapshot') => (await rpc[method]({ sessionID: parent.id })).children[0];
  const incident = (kind) => ({ kind, session: child.id });
  const disposers = [];
  const record = await setupDesktop(ctx, disposers, { now: () => 10 });
  record(incident('handoff'));
  const first = await read();
  assert.equal(first.parentTitle, 'Review changes');
  assert.deepEqual(await read('projectSnapshot'), first);
  record(incident('notice'));
  assert.deepEqual(await read(), first);
  record(incident('handoff'));
  const second = await read();
  assert.equal(second.attention, first.attention);
  assert.notDeepEqual(second.attentionRevisions, first.attentionRevisions);
  record(incident('guard-refused'));
  const third = await read();
  assert.equal(third.attention, 'handoff');
  assert.equal(third.attentionRevisions[0], second.attentionRevisions[0]);
  assert.equal(third.attentionRevisions.length, 2);
  child.time.busy = 11;
  assert.equal((await read()).attentionRevisions, undefined);
  child.time.busy = 5;
  disposers[0]();
  const afterReload = await setupDesktop(ctx, [], { now: () => 10 });
  afterReload(incident('handoff'));
  assert.notDeepEqual((await read()).attentionRevisions, first.attentionRevisions);
});

test('project snapshot scans recent activity and verifies both child and parent locations', async () => {
  const { setupDesktop } = await load('desktop.js');
  const location = { directory: DIR, workspaceID: 'main' };
  const foreignWorkspace = { ...location, workspaceID: 'other' };
  const foreignDirectory = { ...location, directory: '/elsewhere' };
  const anchor = { id: 'ses-anchor', location, title: 'Parent A' };
  const other = { id: 'ses-other', location, title: `Other\n ${'x'.repeat(140)}` };
  const foreign = { id: 'ses-foreign', location: foreignWorkspace, title: 'Private parent' };
  const outside = { id: 'ses-outside', location: foreignDirectory, title: 'Other directory' };
  const { ctx } = host({ sessions: Object.fromEntries([anchor, other, foreign, outside].map((item) => [item.id, item])) });
  ctx.location = location;
  let handlers;
  ctx.rpc = { register: async (contract, methods) => {
    assert.equal(contract.methods.projectSnapshot.output.properties.children.maxItems, 100);
    handlers = methods;
    return { events: { emit: async () => {} }, dispose: async () => {} };
  } };
  const card = (id, parentID = anchor.id, extra = {}) => ({
    id: `ses-${id}`, parentID, location, agent: 'oathbound-scout', outcome: 'succeeded', ...extra,
  });
  const first = Array.from({ length: 100 }, (_, i) => card(i));
  const second = [
    card('flagged', other.id, { outcome: 'failed' }),
    card('foreign-child', anchor.id, { location: foreignWorkspace }),
    card('outside-child', anchor.id, { location: foreignDirectory }),
    card('foreign-parent', foreign.id), card('outside-parent', outside.id), card('missing-parent', 'ses-missing'),
    card('root', undefined, { parentID: undefined }), card('general', anchor.id, { agent: 'general' }),
  ];
  const calls = [];
  ctx.session.list = async (input) => {
    calls.push(input);
    if (!input.cursor) return { data: first, cursor: { next: 'page-2' } };
    if (input.cursor === 'page-2') return { data: second, cursor: { next: 'page-3' } };
    throw new Error('Read past the short page');
  };
  await setupDesktop(ctx, []);
  const project = (sessionID = anchor.id) => handlers.projectSnapshot({ sessionID }, { error: (type) => ({ type }) });
  const result = await project();
  assert.deepEqual(calls, [{ directory: DIR, limit: 100 }, { cursor: 'page-2', limit: 100 }]);
  assert.equal(result.limited, true);
  assert.equal(result.children.length, 100);
  assert.deepEqual(result.children[0], {
    id: 'ses-flagged', agent: 'oathbound-scout', status: 'failed', model: null, parentTitle: `Other ${'x'.repeat(114)}`,
  });
  assert.equal(result.children[1].parentTitle, 'Parent A');
  assert.deepEqual(await project(foreign.id), { type: 'unavailable' });
  assert.deepEqual(await project('invalid'), { type: 'unavailable' });

  ctx.session.list = async () => ({ data: second });
  assert.deepEqual(await project(), { children: [result.children[0]], limited: true });
  ctx.session.list = async () => ({ data: second.filter(({ id }) => id !== 'ses-missing-parent') });
  assert.deepEqual(await project(), { children: [result.children[0]], limited: false });
  let pages = 0;
  ctx.session.list = async () => {
    pages++;
    return { data: Array.from({ length: 100 }, (_, i) => ({ id: `ses-root-${i}`, location })), cursor: { next: 'more' } };
  };
  assert.deepEqual(await project(), { children: [], limited: true });
  assert.equal(pages, 3);
  ctx.session.list = async () => { throw new Error('Unavailable'); };
  assert.deepEqual(await project(), { type: 'unavailable' });
});

test('the built plugin records a guard refusal and handoff notice without disk logging', needsBinary, async (t) => {
  const out = tmp(t);
  stageOpencodePackage(out);
  const { default: plugin } = await import(pathToFileURL(path.join(out, 'index.js')).href);
  const parent = { id: 'ses-parent' };
  const child = { id: 'ses-child', parentID: parent.id, agent: 'oathbound-scout', location: { directory: DIR } };
  const { ctx } = host({
    sessions: { [parent.id]: parent, [child.id]: child },
    contexts: { [child.id]: [{ type: 'assistant', tokens: { input: 20 }, model: { providerID: 'p', id: 'm' } }] },
  });
  const before = [];
  let step;
  ctx.options = { agentLog: false, monitor: false, contextRules: { noticeTokens: 10 } };
  ctx.session.list = async () => ({ data: [child] });
  ctx.session.hook = async (name, handler) => { if (name === 'experimental.step') step = handler; };
  ctx.tool = { hook: async (name, handler) => { if (name === 'execute.before') before.push(handler); }, transform: async () => {} };
  ctx.agent = { transform: async () => {} };
  ctx.skill = { transform: async () => {} };
  let snapshot;
  ctx.rpc = { register: async (_contract, handlers) => {
    assert.equal(before.length, 2);
    snapshot = handlers.snapshot;
    return { events: { emit: async () => {} }, dispose: async () => {} };
  } };
  const cleanup = await plugin.setup(ctx);
  t.after(cleanup);
  await assert.rejects(before[1]({ agent: child.agent, sessionID: child.id, tool: 'edit', input: {} }), /not available|not have|refused/i);
  const event = { sessionID: child.id, messages: [] };
  await step(event);
  assert.equal(event.messages.length, 1);
  const result = await snapshot({ sessionID: parent.id });
  assert.deepEqual(result.timeline.map(({ kind }) => kind), ['notice', 'guard-refused']);
});

const widget = (options, children) => ({ options, children });
const findNodes = (node, predicate) => [
  ...(predicate(node.options) ? [node.options] : []),
  ...(Array.isArray(node.children) ? node.children.flatMap((child) => findNodes(child, predicate)) : []),
];
const findButtons = (node, label = 'Open conversation') => findNodes(node, ({ text }) => text === label);
const boardView = (tree) => tree.children.at(-1).children[0];
const view = { Memo: (_, _version, render) => render(), Handler: (run) => run };

function desktopHarness() {
  const requests = [];
  const commands = [];
  const panels = [];
  const settingsPages = [];
  const listeners = new Map();
  const toggled = [];
  const opened = [];
  const delayed = [];
  const state = { serverID: 'local', tabId: 'tab-1', reviews: [], writes: 0 };
  const storeListeners = [];
  let onConnected;
  const server = {
    OnEvent: (name) => ({ Connect: (run) => listeners.set(name, run) }),
    Connected: { Connect: (run) => { onConnected = run; } },
    RpcAsync: (...args) => new Promise((resolve) => requests.push({ args, resolve })),
  };
  const services = {
    Server: server, Servers: { Current: () => state.serverID }, Layout: { TogglePanel: (id) => toggled.push(id) },
    Store: { Value: (name) => {
      assert.equal(name, 'card-review');
      return { Get: () => state.reviews, Set: (value) => {
        state.writes++;
        state.reviews = value;
        for (const listener of storeListeners) listener();
      }, Changed: { Connect: (run) => storeListeners.push(run) }, Version: () => state.writes };
    } },
    Tabs: { Open: ({ sessionId, server }) => {
      opened.push({ sessionId, server });
      if (state.openError) throw state.openError;
      return state.tabId;
    } },
  };
  const ui = { text: widget, button: widget, row: widget, col: widget, icon: widget, dragItem: widget, dropZone: widget, select: widget };
  const setup = {
    GetService: (name) => services[name],
    CreateSignal: () => ({ Fire() {}, Version: () => 0 }),
    AddPanel: (panel) => panels.push(panel),
    AddSettingsPage: (page) => settingsPages.push(page),
    AddCommand: (command) => commands.push(command),
  };
  const mount = ({ nativeSettings = true } = {}) => {
    if (!nativeSettings) delete setup.AddSettingsPage;
    vm.runInNewContext(fs.readFileSync(require.resolve('../opencode/gui/init.js'), 'utf8'), {
      module: {}, require: (id) => id === '@opencode/ui' ? ui : { defineWindow: (run) => run(setup) },
      task: { spawn: (run) => run(), delay: (_seconds, run) => delayed.push(run) },
    });
    return panels.at(-1);
  };
  const respond = async (children) => {
    requests.at(-1).resolve({ ok: true, json: { output: { children } } });
    await settle();
  };
  return { mount, requests, commands, settingsPages, listeners, toggled, opened, delayed, state, respond,
    connect: (connected) => onConnected(connected) };
}

test('Desktop Settings saves a model variant and can return the agent to Auto', async () => {
  const { mount, requests, settingsPages, state } = desktopHarness();
  mount();
  const [page] = settingsPages;
  assert.equal(page.title, 'Oathbound');
  state.serverID = 'remote';
  page.render(view);
  assert.equal(requests.length, 0);
  state.serverID = 'local';
  page.render(view);
  assert.equal(requests[0].args[1], 'list');
  assert.equal(requests[0].args[3].server, 'local');
  requests[1].resolve({ ok: false });
  const agent = 'oathbound-scout';
  const resolve = async (output, request = requests.at(-1)) => {
    request.resolve({ ok: true, json: { output } });
    await settle();
  };
  await resolve({
    settings: [{ agent, model: null }],
    catalog: [{ id: 'mock/current', name: 'Current', variants: ['high'] }],
  }, requests[0]);
  assert.match(JSON.stringify(page.render(view)), /Enable the optional opencode-quota plugin/);
  const selects = () => findNodes(page.render(view), ({ options }) => Array.isArray(options));
  const save = () => findButtons(page.render(view), 'Save')[0];
  assert.equal(selects()[0].options[0].label, 'Auto');
  assert.equal(save().disabled, true);
  selects()[0].onChange({ value: 'mock/current' });
  assert.deepEqual(Array.from(selects()[1].options, ({ label }) => label), ['Model default', 'high']);
  selects()[1].onChange({ value: 'high' });
  findButtons(page.render(view), 'Reload quota')[0].onPress();
  const quotaReload = requests.at(-1);
  assert.equal(quotaReload.args[0], 'slkiser.opencode-quota');
  assert.equal(save().disabled, false);
  save().onPress();
  assert.equal(requests.at(-1).args[2].model, 'mock/current#high');
  quotaReload.resolve({ ok: false });
  await settle();
  assert.equal(selects()[1].value, 'high');
  assert.match(JSON.stringify(page.render(view)), /Enable the optional opencode-quota plugin/);
  requests.at(-1).resolve({ ok: false });
  await settle();
  assert.equal(save().disabled, false);
  save().onPress();
  await resolve({ agent, model: 'mock/current#high' });
  assert.equal(save().disabled, true);
  selects()[0].onChange({ value: '' });
  const localSave = save();
  const requestCount = requests.length;
  state.serverID = 'remote';
  localSave.onPress();
  assert.equal(requests.length, requestCount);
  state.serverID = 'local';
  save().onPress();
  assert.equal(requests.at(-1).args[2].model, null);
  await resolve({ agent, model: null });
  assert.equal(selects()[0].value, '');

  findButtons(page.render(view), 'Refresh models')[0].onPress();
  await resolve({ settings: [{ agent, model: null, invalid: true }], catalog: [] });
  assert.equal(save().disabled, false);
  save().onPress();
  assert.equal(requests.at(-1).args[2].model, null);
  await resolve({ agent, model: null });
  assert.equal(save().disabled, true);
});

test('Desktop flags an unavailable saved variant and the panel still mounts on older hosts', async () => {
  const oldHost = desktopHarness();
  assert.equal(oldHost.mount({ nativeSettings: false }).id, 'main');
  assert.equal(oldHost.settingsPages.length, 0);

  const { mount, requests, settingsPages } = desktopHarness();
  mount();
  const [page] = settingsPages;
  page.render(view);
  requests[1].resolve({ ok: false });
  requests[0].resolve({ ok: true, json: { output: {
    settings: [{ agent: 'oathbound-scout', model: 'mock/current#gone' }],
    catalog: [{ id: 'mock/current', name: 'Current', variants: ['high'] }],
  } } });
  await settle();
  const tree = page.render(view);
  assert.equal(findButtons(tree, 'Save')[0].disabled, true);
  const [, efforts] = findNodes(tree, ({ options }) => Array.isArray(options));
  assert.equal(efforts.options.at(-1).label, 'gone (unavailable)');
  efforts.onChange({ value: '' });
  assert.equal(findButtons(page.render(view), 'Save')[0].disabled, false);
});

test('Desktop reads local provider quota without requesting a provider refresh', async () => {
  const { mount, requests, settingsPages, state, delayed } = desktopHarness();
  mount();
  const [page] = settingsPages;
  const text = () => JSON.stringify(page.render(view));
  const reload = () => findButtons(page.render(view), 'Reload quota')[0];
  assert.match(text(), /Provider quota.*Loading quota/);
  assert.equal(reload().disabled, true);
  reload().onPress();
  assert.equal(requests.length, 2);
  const request = JSON.stringify(['slkiser.opencode-quota', 'snapshot', {}, { server: 'local', timeout: 10 }]);
  assert.equal(JSON.stringify(requests[1].args), request);
  requests[0].resolve({ ok: true, json: { output: { settings: [], catalog: [] } } });
  const respond = async (providers) => {
    requests.at(-1).resolve({ ok: true, json: { output: { snapshot: { version: 6, providers } } } });
    await settle();
  };
  const provider = (label, rows, extra = {}) => ({ providerId: 'p', label, rows, refreshing: false, ...extra });
  const usd = (decimal) => ({ decimal, unit: { kind: 'currency', code: 'USD' } });
  await respond([
    provider('Claude', [
      { label: 'Weekly', account: 'work', percentRemaining: -5, resetsAt: '2026-12-30T10:45:00-03:00' },
      { label: 'Weekly', account: 'home', percentRemaining: 57.3 },
    ], { error: { code: 'network', detail: 'Private provider error' } }),
    provider('Codex\u202e', [
      { label: '5h', percentRemaining: 120 },
      { label: 'Resets', amount: { decimal: '2', unit: { kind: 'count', unit: 'unit' } } },
      { label: 'Codex credits', text: 'Unlimited credits' },
    ], { okAtMs: 1, refreshing: true }),
    provider('DeepSeek', [{ label: 'Balance', amount: usd('-1.5000') }, { label: 'Available', flag: false }]),
    provider('OpenCode Go', [], { refreshing: true }),
    provider('Gemini', [], { error: { code: 'login_expired' }, okAtMs: 1 }),
    provider('Copilot', [], { okAtMs: 1 }),
    provider('Ollama', []),
  ]);
  assert.match(text(), /Claude · Stale.*work · Weekly: 100% used · Limit reached · Resets 2026-12-30 13:45:00 UTC/);
  assert.match(text(), /home · Weekly: 42\.7% used"/);
  assert.match(text(), /Codex · Current.*5h: 0% used.*Resets: 2 units.*Codex credits: Unlimited credits.*updating this provider/);
  assert.match(text(), /DeepSeek · Current.*Balance: -1\.5000 USD.*Available: No/);
  assert.match(text(), /OpenCode Go · Loading.*Gemini · Unavailable.*Copilot · Current.*No usage or balance.*Ollama · Unavailable/);
  assert.doesNotMatch(text(), /Private provider error/);
  assert.equal(requests.length, 2);
  assert.equal(delayed.length, 0);

  const localReload = reload();
  state.serverID = 'remote';
  assert.doesNotMatch(text(), /Provider quota|Claude Work/);
  localReload.onPress();
  assert.equal(requests.length, 2);
  state.serverID = 'local';
  reload().onPress();
  assert.equal(JSON.stringify(requests[2].args), request);
  for (const malformed of [
    { rows: null },
    { rows: [null] },
    { rows: [{ label: 'Weekly' }] },
    { rows: [{ label: 'Weekly', percentRemaining: '10' }] },
    { rows: [{ label: 'Weekly', percentRemaining: 10, resetsAt: 'soon' }] },
    { rows: [{ label: 'Balance', amount: usd('unreadable') }] },
  ]) {
    await respond([provider('Invalid provider', [], { error: { code: 'internal', detail: 'Private payload' }, ...malformed })]);
    const requestCount = requests.length;
    assert.match(text(), /Quota returned an invalid snapshot/);
    assert.doesNotMatch(text(), /Claude Work|Invalid provider|Private payload/);
    assert.equal(requests.length, requestCount);
    reload().onPress();
  }
  await respond([]);
  assert.match(text(), /No quota sources reported/);
});

test('Desktop explains attention, toggles finished tasks, and opens only current child conversations', async () => {
  const { mount, requests, commands, listeners, toggled, opened, delayed, state, respond, connect } = desktopHarness();
  const panel = mount();
  assert.equal(commands[0].slash.name, 'oathbound');
  commands[0].run();
  assert.deepEqual(toggled, ['main']);

  const first = { sessionId: 'ses-first', directory: DIR };
  const second = { sessionId: 'ses-second', directory: DIR };
  panel.onFocus(first);
  panel.onFocus(second);
  assert.equal(JSON.stringify(requests[1].args),
    JSON.stringify(['oathbound-desktop', 'snapshot', { sessionID: second.sessionId }, { directory: DIR, server: 'local', timeout: 10 }]));
  const answer = (agent, activity = {}, timeline = []) => ({ ok: true, json: { output: {
    children: [{ id: 'ses-child', agent, status: 'running', model: 'provider/model', ...activity }], timeline,
  } } });
  const olderSnapshot = answer('oathbound-smith');
  olderSnapshot.json.output.children.push({
    id: 'ses-invalid-time', agent: 'oathbound-sentinel', status: 'idle', model: null,
    lastActivityAt: Number.MAX_SAFE_INTEGER,
  });
  requests[1].resolve(olderSnapshot);
  requests[0].resolve(answer('oathbound-scout'));
  await settle();
  const rendered = JSON.stringify(panel.render(view, second));
  assert.match(rendered, /oathbound-smith/);
  assert.match(rendered, /oathbound:smith/);
  assert.match(rendered, /In progress · 2/);
  assert.match(rendered, /Needs attention · 0/);
  assert.match(rendered, /Finished · 0 — Show/);
  assert.doesNotMatch(rendered, /Last activity:|Started:/);
  assert.doesNotMatch(rendered, /oathbound-scout/);
  const execution = listeners.get('session.execution.');
  execution({ serverId: 'remote', data: { sessionID: 'ses-child' } });
  assert.equal(requests.length, 2);
  execution({ serverId: 'local', data: { sessionID: 'ses-child' } });
  assert.equal(requests.length, 3);
  execution({ serverId: 'local', data: { sessionID: 'ses-child' } });
  const board = answer('oathbound-smith', {
    title: 'Update the panel', status: 'succeeded', lastActivityAt: Date.UTC(2026, 11, 30, 13, 45),
  }, [{ sessionID: 'ses-child', time: 10, kind: 'idle-stall', error: 'Private details' }]);
  board.json.output.children.push(
    { id: 'ses-handoff', agent: 'oathbound-assayer', status: 'succeeded', attention: 'handoff-refused' },
    { id: 'ses-failed', agent: 'oathbound-scout', status: 'failed' },
    { id: 'ses-interrupted', agent: 'oathbound-scribe', status: 'interrupted' },
    { id: 'ses-running', agent: 'oathbound-witness', status: 'running', lastActivityAt: Date.UTC(2026, 11, 30, 13, 46) },
    { id: 'ses-idle', agent: 'oathbound-scholar', status: 'idle' },
  );
  requests[2].resolve(board);
  await settle();
  assert.equal(requests.length, 4);
  const updated = panel.render(view, second);
  const content = JSON.stringify(updated);
  assert.equal(boardView(updated).options.wrap, true);
  for (const lane of boardView(updated).children) {
    assert.equal(lane.options.w, 216);
    assert.equal(lane.options.grow, 1);
  }
  const lanes = Object.fromEntries(boardView(updated).children.map(({ options, children }) =>
    [options.key, { heading: children[0].options.text ?? children[0].options, cards: children.slice(1).map((card) => card.options.key) }]));
  assert.deepEqual(JSON.parse(JSON.stringify(lanes)), {
    'Needs attention': { heading: 'Needs attention · 3', cards: ['ses-handoff', 'ses-failed', 'ses-interrupted'] },
    'In progress': { heading: 'In progress · 2', cards: ['ses-running', 'ses-idle'] },
    Finished: { heading: 'Finished · 1 — Show', cards: [] },
  });
  assert.doesNotMatch(content, /Update the panel/);
  assert.match(content, /Started: 2026-12-30 13:46:00 UTC/);
  assert.match(content, /Start a fresh subagent with the handoff report/);
  assert.match(content, /Run failed/);
  assert.match(content, /Run interrupted/);
  assert.doesNotMatch(content, /Private details|Recent incidents/);
  const finishedToggle = (tree) => boardView(tree).children[2].children[0].options;
  assert.equal(findButtons(updated).length, 5);
  finishedToggle(updated).onPress();
  const expanded = panel.render(view, second);
  assert.match(JSON.stringify(expanded), /Update the panel.*Run completed.*Last activity: 2026-12-30 13:45:00 UTC/);
  const openButtons = findButtons(expanded);
  assert.equal(openButtons.length, 6);
  openButtons[5].onPress();
  assert.deepEqual(opened, [{ sessionId: 'ses-child', server: 'local' }]);
  state.tabId = null;
  openButtons[0].onPress();
  assert.deepEqual(opened[1], { sessionId: 'ses-handoff', server: 'local' });
  const retryButtons = () => findButtons(panel.render(view, second), 'Could not open. Retry');
  assert.equal(retryButtons().length, 1);
  state.tabId = 'tab-1';
  state.openError = new Error('Server disconnected');
  retryButtons()[0].onPress();
  assert.equal(retryButtons().length, 1);
  state.openError = undefined;
  retryButtons()[0].onPress();
  assert.equal(retryButtons().length, 0);
  finishedToggle(expanded).onPress();
  assert.doesNotMatch(JSON.stringify(panel.render(view, second)), /Update the panel/);
  state.serverID = 'remote';
  openButtons[0].onPress();
  assert.equal(opened.length, 4);
  state.serverID = 'local';
  panel.onFocus(first);
  openButtons[0].onPress();
  assert.equal(opened.length, 4);
  panel.onClose(first);
  requests[3].resolve(answer('oathbound-witness'));
  requests[4].resolve(answer('oathbound-scout'));
  await settle();
  const unavailable = JSON.stringify(panel.render(view, second));
  assert.match(unavailable, /Task board unavailable/);
  assert.doesNotMatch(unavailable, /oathbound-witness/);
  panel.onFocus(second);
  await respond([]);
  const dispatch = (type, data) => listeners.get(type)({ type, data, serverId: 'local', directory: DIR });
  dispatch('session.created', { info: { parentID: second.sessionId } });
  assert.equal(requests.length, 7);
  await respond(board.json.output.children);
  dispatch('session.renamed', { sessionID: 'ses-child' });
  assert.equal(requests.length, 8);
  await respond(board.json.output.children);
  dispatch('rpc.oathbound-desktop.changed', {});
  assert.equal(requests.length, 9);
  const removedChildButton = findButtons(panel.render(view, second))[0];
  await respond([]);
  removedChildButton.onPress();
  assert.equal(opened.length, 4);
  connect(true);
  assert.equal(requests.length, 10);
  await respond([]);
  assert.match(JSON.stringify(panel.render(view, second)), /No active work/);

  const narrow = { ...second, width: 360 };
  const narrowBoard = () => panel.render(view, narrow);
  const click = (label) => findButtons(narrowBoard(), label)[0].onPress();
  assert.equal(boardView(narrowBoard()).children[0].options.w, 'full');
  click('Show board');
  assert.equal(boardView(narrowBoard()).options.wrap, true);
  click('Show compact list');
  assert.equal(boardView(panel.render(view, { ...second, width: 800 })).children[0].options.w, 'full');

  click('This project');
  const abandoned = requests.at(-1);
  assert.equal(abandoned.args[1], 'projectSnapshot');
  click('This session');
  assert.equal(requests.at(-1).args[1], 'snapshot');
  await respond([]);
  abandoned.resolve(answer('oathbound-breaker'));
  await settle();
  assert.doesNotMatch(JSON.stringify(narrowBoard()), /oathbound-breaker/);

  click('This project');
  assert.equal(requests.at(-1).args[1], 'projectSnapshot');
  requests.at(-1).resolve({ ok: true, json: { output: {
    limited: true,
    children: [{ id: 'ses-from-other-parent', title: 'Audit startup', agent: 'oathbound-sentinel',
      parentTitle: 'Review launch', status: 'failed' }],
  } } });
  await settle();
  const projectContent = JSON.stringify(narrowBoard());
  assert.match(projectContent, /Project results may be incomplete/);
  assert.match(projectContent, /Audit startup.*oathbound-sentinel · Run failed.*From: Review launch/);
  click('Open conversation');
  assert.deepEqual(opened.at(-1), { sessionId: 'ses-from-other-parent', server: 'local' });
  const beforeEvents = requests.length;
  dispatch('session.execution.', { sessionID: 'ses-unseen-child' });
  dispatch('session.execution.', { sessionID: 'ses-another-child' });
  assert.equal(requests.length, beforeEvents);
  assert.equal(delayed.length, 1);
  delayed.shift()();
  assert.equal(requests.at(-1).args[1], 'projectSnapshot');
  dispatch('session.execution.', { sessionID: 'ses-during-refresh' });
  delayed.shift()();
  assert.equal(requests.length, beforeEvents + 1);
  requests.at(-1).resolve({ ok: false });
  await settle();
  assert.equal(requests.length, beforeEvents + 1);
  assert.equal(delayed.length, 1);
  assert.match(JSON.stringify(narrowBoard()), /Showing last results/);
  assert.match(JSON.stringify(narrowBoard()), /Audit startup/);
  assert.equal(findButtons(narrowBoard())[0].disabled, true);
  const beforeStaleClick = opened.length;
  click('Open conversation');
  assert.equal(opened.length, beforeStaleClick);
  delayed.shift()();
  assert.equal(requests.length, beforeEvents + 2);
  await respond([]);
  assert.doesNotMatch(JSON.stringify(narrowBoard()), /Showing last results/);

  panel.onFocus(first);
  assert.equal(requests.at(-1).args[1], 'projectSnapshot');
  await respond([]);
  const otherDirectory = { ...first, directory: '/another-project' };
  panel.onFocus(otherDirectory);
  assert.equal(requests.at(-1).args[1], 'snapshot');
  await respond([]);
  findButtons(panel.render(view, otherDirectory), 'This project')[0].onPress();
  await respond([]);
  state.serverID = 'remote';
  panel.onFocus(otherDirectory);
  assert.equal(requests.at(-1).args[1], 'snapshot');
  assert.equal(requests.at(-1).args[3].server, 'remote');
  await respond([]);
});

test('Desktop card details share reversible review marks and reject stale drops', async () => {
  const { mount, state, requests, respond } = desktopHarness();
  let panel = mount();
  const props = { sessionId: 'ses-parent', directory: DIR, width: 820 };
  const flagged = { id: 'ses-flagged', title: 'Audit startup', parentTitle: 'Release review', agent: 'oathbound-sentinel',
    status: 'running', attention: 'handoff', attentionRevisions: ['first'], lastActivityAt: 10 };
  const complete = { id: 'ses-complete', agent: 'oathbound-scribe', status: 'succeeded', lastActivityAt: 20 };
  const failed = { id: 'ses-failed', agent: 'oathbound-smith', status: 'failed', lastActivityAt: 30 };
  const flaggedFailure = { ...failed, attention: 'handoff', attentionRevisions: ['failed-handoff'] };
  const render = () => panel.render(view, props);
  const text = () => JSON.stringify(render());
  const button = (label) => findButtons(render(), label)[0];
  const click = (label) => button(label).onPress();
  const drag = (id) => findNodes(render(), (node) => node.key === `drag-${id}` && typeof node.data === 'string')[0];
  const drop = () => findNodes(render(), (node) => typeof node.onDrop === 'function')[0];

  panel.onFocus(props);
  await respond([flagged, complete, flaggedFailure]);
  click('Details');
  assert.match(text(), /Card details.*Audit startup.*From: Release review.*Handoff requested/);
  assert.doesNotMatch(text(), /Mark reviewed/);
  const firstDrop = drop();
  const firstDrag = drag(flagged.id);
  firstDrop.onDrop({ group: firstDrag.group, data: 'unrecognized' });
  firstDrop.onDrop({ group: 'foreign-group', data: firstDrag.data });
  assert.equal(state.writes, 0);
  firstDrop.onDrop(firstDrag);
  assert.match(text(), /Attention acknowledged/);
  assert.match(text(), /Needs attention · 1/);
  click('Undo acknowledgement');
  assert.match(text(), /Needs attention · 2/);
  click('Acknowledge');
  const undoOld = button('Undo acknowledgement').onPress;
  click('Refresh');
  const newIncident = { ...flagged, attentionRevisions: ['second', 'refusal'] };
  await respond([newIncident, complete, flaggedFailure]);
  undoOld();
  firstDrop.onDrop(firstDrag);
  assert.equal(state.writes, 3);
  assert.match(text(), /Needs attention · 2/);

  click('Acknowledge');
  const failureDrop = drop();
  failureDrop.onDrop(drag(failed.id));
  assert.match(text(), /Needs attention · 0/);
  click('Refresh');
  const finishedHandoff = { ...newIncident, status: 'succeeded', lastActivityAt: 15, attentionRevisions: ['second'] };
  await respond([finishedHandoff, complete, failed]);
  assert.match(text(), /Needs attention · 0/);
  assert.match(text(), /Finished · 3 — Show/);
  click('Finished · 3 — Show');
  const reviewDrop = drop();
  reviewDrop.onDrop(drag(complete.id));
  assert.match(text(), /This run is reviewed/);
  click('Undo review');
  click('Show compact list');
  assert.equal(drop(), undefined);
  click('Mark reviewed');
  assert.match(text(), /This run is reviewed/);
  assert.doesNotMatch(JSON.stringify(state.reviews), /Audit startup|Release review|Handoff requested/);

  click('This project');
  await respond([finishedHandoff, complete, failed]);
  assert.match(text(), /Needs attention · 0/);
  click('Finished · 3 — Show');
  assert.match(text(), /Reviewed/);
  panel.onClose(props);
  panel = mount();
  panel.onFocus(props);
  await respond([finishedHandoff, complete, failed]);
  assert.match(text(), /Needs attention · 0/);
  click('Finished · 3 — Show');
  assert.match(text(), /Reviewed/);

  click('This project');
  await respond([finishedHandoff, complete, failed]);
  click('Finished · 3 — Show');
  const finished = boardView(render()).children.at(-1);
  findButtons(finished, 'Details')[1].onPress();
  const undoReview = button('Undo review').onPress;
  click('Refresh');
  requests.at(-1).resolve({ ok: false });
  await settle();
  assert.equal(button('Undo review').disabled, true);
  undoReview();
  const writes = state.writes;
  click('Refresh');
  await respond([finishedHandoff, { ...complete, lastActivityAt: 40 }, { ...failed, lastActivityAt: 50 }]);
  undoReview();
  assert.equal(state.writes, writes);
  assert.match(text(), /Needs attention · 1/);
  assert.match(text(), /Mark reviewed/);
  assert.doesNotMatch(text(), /This run is reviewed/);

  const reviewNew = button('Mark reviewed').onPress;
  state.serverID = 'another-server';
  reviewNew();
  assert.equal(state.writes, writes);
  panel.onFocus(props);
  await respond([newIncident, complete, failed]);
  assert.match(text(), /Needs attention · 2/);
  state.serverID = 'http://example.test:4096';
  panel.onFocus(props);
  await respond([flagged]);
  click('Details');
  click('Acknowledge');
  assert.equal(state.writes, writes + 1);
  for (const address of ['https://example.test/path?key=sample', 'https://user:sample@example.test']) {
    state.serverID = address;
    panel.onFocus(props);
    await respond([flagged]);
    click('Details');
    assert.match(text(), /Review actions are unavailable for this server address/);
    assert.equal(button('Acknowledge'), undefined);
    assert.equal(drag(flagged.id), undefined);
    assert.equal(state.writes, writes + 1);
  }
  state.serverID = 'local';
  panel.onFocus({ ...props, directory: '/another-project' });
  await respond([newIncident, complete, failed]);
  assert.match(JSON.stringify(panel.render(view, { ...props, directory: '/another-project' })), /Needs attention · 2/);
});
