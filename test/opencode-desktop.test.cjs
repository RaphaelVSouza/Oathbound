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
  assert.equal((await snapshot(parent.id)).children[0].attention, 'handoff');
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

test('Desktop explains attention, toggles finished tasks, and opens only current child conversations', async () => {
  const requests = [];
  const commands = [];
  const panels = [];
  const listeners = new Map();
  const toggled = [];
  const opened = [];
  const delayed = [];
  let onConnected;
  let tabId = 'tab-1';
  let openError;
  let serverID = 'local';
  const server = {
    OnEvent: (name) => ({ Connect: (run) => listeners.set(name, run) }),
    Connected: { Connect: (run) => { onConnected = run; } },
    RpcAsync: (...args) => new Promise((resolve) => requests.push({ args, resolve })),
  };
  const services = {
    Server: server, Servers: { Current: () => serverID }, Layout: { TogglePanel: (id) => toggled.push(id) },
    Tabs: { Open: ({ sessionId, server }) => {
      opened.push({ sessionId, server });
      if (openError) throw openError;
      return tabId;
    } },
  };
  const widget = (options, children) => ({ options, children });
  const findButtons = ({ options, children }, label = 'Open conversation') => {
    if (options.text === label) return [options];
    return Array.isArray(children) ? children.flatMap((child) => findButtons(child, label)) : [];
  };
  const ui = { text: widget, button: widget, row: widget, col: widget, icon: widget };
  const setup = {
    GetService: (name) => services[name],
    CreateSignal: () => ({ Fire() {}, Version: () => 0 }),
    AddPanel: (panel) => panels.push(panel),
    AddCommand: (command) => commands.push(command),
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../opencode/gui/init.js'), 'utf8'), {
    module: {}, require: (id) => id === '@opencode/ui' ? ui : { defineWindow: (run) => run(setup) },
    task: { spawn: (run) => run(), delay: (_seconds, run) => delayed.push(run) },
  });
  assert.equal(commands[0].slash.name, 'oathbound');
  commands[0].run();
  assert.deepEqual(toggled, ['main']);

  const [panel] = panels;
  const first = { sessionId: 'ses-first', directory: DIR };
  const second = { sessionId: 'ses-second', directory: DIR };
  const view = { Memo: (_, _version, render) => render(), Handler: (run) => run };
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
  assert.equal(updated.children[1].options.wrap, true);
  for (const lane of updated.children[1].children) {
    assert.equal(lane.options.w, 216);
    assert.equal(lane.options.grow, 1);
  }
  const lanes = Object.fromEntries(updated.children[1].children.map(({ options, children }) =>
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
  const finishedToggle = (tree) => tree.children[1].children[2].children[0].options;
  assert.equal(findButtons(updated).length, 5);
  finishedToggle(updated).onPress();
  const expanded = panel.render(view, second);
  assert.match(JSON.stringify(expanded), /Update the panel.*Run completed.*Last activity: 2026-12-30 13:45:00 UTC/);
  const openButtons = findButtons(expanded);
  assert.equal(openButtons.length, 6);
  openButtons[5].onPress();
  assert.deepEqual(opened, [{ sessionId: 'ses-child', server: 'local' }]);
  tabId = null;
  openButtons[0].onPress();
  assert.deepEqual(opened[1], { sessionId: 'ses-handoff', server: 'local' });
  const retryButtons = () => findButtons(panel.render(view, second), 'Could not open. Retry');
  assert.equal(retryButtons().length, 1);
  tabId = 'tab-1';
  openError = new Error('Server disconnected');
  retryButtons()[0].onPress();
  assert.equal(retryButtons().length, 1);
  openError = undefined;
  retryButtons()[0].onPress();
  assert.equal(retryButtons().length, 0);
  finishedToggle(expanded).onPress();
  assert.doesNotMatch(JSON.stringify(panel.render(view, second)), /Update the panel/);
  serverID = 'remote';
  openButtons[0].onPress();
  assert.equal(opened.length, 4);
  serverID = 'local';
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
  const respond = async (children) => {
    requests.at(-1).resolve({ ok: true, json: { output: { children } } });
    await settle();
  };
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
  onConnected(true);
  assert.equal(requests.length, 10);
  await respond([]);
  assert.match(JSON.stringify(panel.render(view, second)), /No active work/);

  const narrow = { ...second, width: 360 };
  const narrowBoard = () => panel.render(view, narrow);
  const click = (label) => findButtons(narrowBoard(), label)[0].onPress();
  assert.equal(narrowBoard().children[1].children[0].options.w, 'full');
  click('Show board');
  assert.equal(narrowBoard().children[1].options.wrap, true);
  click('Show compact list');
  assert.equal(panel.render(view, { ...second, width: 800 }).children[1].children[0].options.w, 'full');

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
  serverID = 'remote';
  panel.onFocus(otherDirectory);
  assert.equal(requests.at(-1).args[1], 'snapshot');
  assert.equal(requests.at(-1).args[3].server, 'remote');
  await respond([]);
});
