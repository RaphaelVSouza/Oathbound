'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { buildPlugin, findNativeHookBinary, stageOpencodePackage } = require('../tools/build-plugin.cjs');
const { convertAgent } = require('../tools/opencode-package.cjs');
const { install, parseArgs } = require('../tools/install.ts');

const ROOT = path.resolve(__dirname, '..');
const hasBinary = (() => { try { findNativeHookBinary(ROOT); return true; } catch { return false; } })();
const needsBinary = { skip: hasBinary ? false : 'native hook binary not built' };
const load = (file) => import(pathToFileURL(path.join(ROOT, 'opencode', file)).href);

function tmp(t, prefix = 'oathbound-oc-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const denied = (rules) => rules.filter((rule) => rule.effect === 'deny').map((rule) => rule.action);

test('agent conversion emits only deny rules and keeps read-only roles read-only', () => {
  const dir = path.join(ROOT, 'claude', 'agents');
  for (const file of fs.readdirSync(dir).filter((name) => name.endsWith('.md'))) {
    const agent = convertAgent(fs.readFileSync(path.join(dir, file), 'utf8'), file);
    const rules = JSON.parse(/^permissions: (.*)$/m.exec(agent.markdown)[1]);
    assert.equal(agent.id, `oathbound-${file.slice(0, -3)}`);
    assert.equal(agent.policy.guardType, `oathbound:${file.slice(0, -3)}`);
    assert.match(agent.markdown, /^---\ndescription: ".+"\nmode: subagent\n/);
    assert.equal(rules.every((rule) => rule.effect === 'deny'), true, file);
    assert.equal(denied(rules).includes('subagent'), true, file);
    assert.equal(denied(rules).includes('execute'), true, file);
    if (!['oathbound-scribe', 'oathbound-smith'].includes(agent.id)) {
      assert.equal(denied(rules).includes('edit'), true, file);
      assert.equal(agent.policy.tools.some((tool) => ['edit', 'write', 'patch'].includes(tool)), false, file);
    }
  }
});

test('agent conversion rejects a tool without an OpenCode mapping', () => {
  const raw = '---\nname: x\ndescription: d\ntools: Read, Teleport\nmodel: haiku\n---\nbody\n';
  assert.throws(() => convertAgent(raw, 'x.md'), /No OpenCode mapping for tool "Teleport"/);
});

test('agent conversion inlines preloaded skills and rejects a missing one', (t) => {
  const file = path.join(ROOT, 'claude', 'agents', 'sentinel.md');
  const { markdown } = convertAgent(fs.readFileSync(file, 'utf8'), 'sentinel.md');
  assert.match(markdown, /^## Preloaded skill: appsec-reference$/m);
  assert.match(markdown, /\| 862 \| Missing Authorization \| REVIEW \|/);
  const raw = '---\nname: x\ndescription: d\ntools: Read\nskills:\n  - absent\n---\nbody\n';
  assert.throws(() => convertAgent(raw, 'x.md', tmp(t)), /Preloaded skill "absent" not found/);
});

test('the opencode package is self-contained and keeps overrides out of other hosts', needsBinary, (t) => {
  const out = tmp(t);
  stageOpencodePackage(out, ROOT);
  const policy = JSON.parse(fs.readFileSync(path.join(out, 'policy.json'), 'utf8'));
  assert.equal(fs.existsSync(path.join(out, 'native', 'bin', policy.binary)), true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(out, 'package.json'), 'utf8')).dependencies, undefined);
  assert.equal(Object.keys(policy.agents).length, 8);
  assert.equal(policy.skills.find((skill) => skill.id === 'grill-me').autoinvoke, false);
  assert.deepEqual(
    fs.readFileSync(path.join(out, 'skills/oathkeeper/SKILL.md')),
    fs.readFileSync(path.join(ROOT, 'skills/oathkeeper/SKILL.opencode.md')),
  );

  const repoOut = path.join(ROOT, '.scratch', `oc-test-${process.pid}`);
  t.after(() => fs.rmSync(repoOut, { recursive: true, force: true }));
  fs.mkdirSync(path.dirname(repoOut), { recursive: true });
  buildPlugin('agy', repoOut);
  assert.equal(fs.existsSync(path.join(repoOut, 'skills/oathkeeper/SKILL.opencode.md')), false);
});

test('every OpenCode plugin module ships and loads from the built package', needsBinary, async (t) => {
  const out = tmp(t);
  stageOpencodePackage(out, ROOT);
  // Listed from the sources, so a module left out of the copy list fails here.
  const modules = fs.readdirSync(path.join(ROOT, 'opencode')).filter((name) => name.endsWith('.js'));
  for (const file of modules) await import(pathToFileURL(path.join(out, file)).href);
});

test('the guard adapter allows, denies and fails open like a Claude command hook', async (t) => {
  const { runGuard } = await load('guard.js');
  const dir = tmp(t);
  const fake = (name, source) => {
    const file = path.join(dir, `${name}.js`);
    fs.writeFileSync(file, source);
    return (options = {}) => runGuard(process.execPath, {}, { args: [file], ...options });
  };
  const decision = "process.stdout.write(JSON.stringify({hookSpecificOutput:{permissionDecision:'deny',permissionDecisionReason:'no'}}))";

  assert.deepEqual(await fake('allow', '')(), { deny: null, warning: null });
  assert.deepEqual(await fake('deny', decision)(), { deny: 'no', warning: null });
  assert.equal((await fake('exit2', "process.stderr.write('blocked'); process.exit(2)")()).deny, 'blocked');
  for (const run of [
    fake('crash', 'process.exit(1)'),
    fake('garbage', "process.stdout.write('not json')"),
    () => fake('slow', 'setTimeout(() => {}, 30000)')({ timeoutMs: 200 }),
    () => runGuard(path.join(dir, 'missing-binary'), {}),
  ]) {
    const result = await run();
    assert.equal(result.deny, null);
    assert.match(result.warning, /not checked/);
  }
});

test('the tool hook enforces the allowlist and sends Claude-shaped payloads for shell and read', async () => {
  const { createToolGuard } = await load('index.js');
  const sent = [];
  const hook = createToolGuard({
    agents: { 'oathbound-assayer': { guardType: 'oathbound:assayer', tools: ['read', 'shell', 'playwright_browser_click'] } },
    binary: 'unused',
    env: { AGENT_AUDIT_DIR: 'audit' },
    guard: async (_binary, payload) => {
      sent.push(payload);
      return { deny: payload.tool_input.command === 'bad' ? 'denied by guard' : null, warning: null };
    },
  });
  const call = (tool, input = {}, agent = 'oathbound-assayer') => hook({ tool, input, agent, sessionID: 's', id: 'c' });

  await call('shell', { command: 'git status' });
  await call('read', { path: 'a.txt', limit: 5 });
  await call('playwright_browser_click');
  await assert.rejects(call('shell', { command: 'bad' }), /denied by guard/);
  await assert.rejects(call('bash', { command: 'bad' }), /denied by guard/);
  await assert.rejects(call('write'), /"write" is not available to oathbound-assayer\. Tools of this role: read, shell, playwright_browser_click\.$/);
  await assert.rejects(call('some_mcp_delete'), /not available/);
  await call('write', {}, 'build');
  await call('write', {}, 'constructor');

  assert.equal(sent.length, 4);
  assert.equal(sent[0].agent_type, 'oathbound:assayer');
  assert.equal(sent[0].tool_name, 'Bash');
  assert.deepEqual(sent[1].tool_input, { file_path: 'a.txt', offset: undefined, limit: 5 });
});

test('the tool hook blocks a destructive command through the real native binary', needsBinary, async (t) => {
  const { createToolGuard } = await load('index.js');
  const audit = tmp(t);
  const hook = createToolGuard({
    agents: { 'oathbound-smith': { guardType: 'oathbound:smith', tools: ['shell'] } },
    binary: findNativeHookBinary(ROOT),
    env: { ...process.env, AGENT_AUDIT_DIR: audit },
  });
  const call = (command) => hook({ tool: 'shell', input: { command }, agent: 'oathbound-smith', sessionID: 's', id: 'c' });
  await call('git status');
  await assert.rejects(call('git push'), /git push/);
});

test('parseArgs limits dry-run and uninstall to opencode', () => {
  assert.equal(parseArgs(['--runner', 'opencode', '--dry-run']).dryRun, true);
  assert.throws(() => parseArgs(['--dry-run']), /require --runner opencode/);
  assert.throws(() => parseArgs(['--runner', 'claude', '--uninstall']), /require --runner opencode/);
  assert.throws(() => parseArgs(['--runner', 'opencode', '--global', '--prune']), /do not apply/);
  assert.throws(() => install({ runner: 'all', dryRun: true, global: true }), /require --runner opencode/);
});

test('installer reports retired agent files without touching them', needsBinary, (t) => {
  const home = tmp(t);
  const agents = path.join(home, '.config', 'opencode', 'agents');
  fs.mkdirSync(agents, { recursive: true });
  for (const name of ['oathkeeper.md', 'notary.md', 'smith.md']) fs.writeFileSync(path.join(agents, name), 'mine');

  const result = install({ runner: 'opencode', global: true, homeDir: home });
  assert.deepEqual(result.retired, [path.join(agents, 'oathkeeper.md'), path.join(agents, 'notary.md')]);
  for (const name of ['oathkeeper.md', 'notary.md', 'smith.md']) {
    assert.equal(fs.readFileSync(path.join(agents, name), 'utf8'), 'mine');
  }
});

test('installer dry-runs, installs, preserves local edits, upgrades and uninstalls', needsBinary, (t) => {
  const home = tmp(t);
  const configDir = path.join(home, '.config', 'opencode');
  const userAgent = path.join(configDir, 'agents', 'smith.md');
  fs.mkdirSync(path.dirname(userAgent), { recursive: true });
  fs.writeFileSync(userAgent, 'mine');
  const run = (extra = {}) => install({ runner: 'opencode', global: true, homeDir: home, ...extra });
  const pluginDir = path.join(configDir, 'plugins', 'oathbound');

  const planned = run({ dryRun: true });
  assert.equal(planned.written.includes('index.js'), true);
  assert.equal(fs.existsSync(pluginDir), false);
  assert.equal(fs.existsSync(path.join(home, '.oathbound')), false);

  run();
  assert.equal(fs.existsSync(path.join(pluginDir, 'policy.json')), true);
  assert.deepEqual(run().written, []);

  const manifestPath = path.join(home, '.oathbound', 'opencode-manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const guard = path.join(pluginDir, 'guard.js');
  fs.writeFileSync(guard, 'older release');
  manifest.files.find((file) => file.path === 'guard.js').sha256 = require('node:crypto').createHash('sha256').update('older release').digest('hex');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest));
  fs.writeFileSync(path.join(pluginDir, 'index.js'), 'local edit');

  const plain = run();
  assert.deepEqual(plain.outdated, ['guard.js']);
  assert.deepEqual(plain.preserved, ['index.js']);
  const upgraded = run({ upgrade: true });
  assert.deepEqual(upgraded.written, ['guard.js']);
  assert.equal(fs.readFileSync(path.join(pluginDir, 'index.js'), 'utf8'), 'local edit');

  assert.equal(run({ uninstall: true, dryRun: true }).removed.length > 0, true);
  assert.equal(fs.existsSync(guard), true);
  run({ uninstall: true });
  assert.deepEqual(fs.readdirSync(pluginDir), ['index.js']);
  assert.equal(fs.existsSync(manifestPath), false);
  assert.equal(fs.readFileSync(userAgent, 'utf8'), 'mine');
  assert.throws(() => run({ uninstall: true }), /No Oathbound OpenCode installation/);
});

test('installer refuses a plugin directory it did not install, and all does not include opencode', needsBinary, (t) => {
  const project = tmp(t);
  const pluginDir = path.join(project, '.opencode', 'plugins', 'oathbound');
  fs.mkdirSync(pluginDir, { recursive: true });
  fs.writeFileSync(path.join(pluginDir, 'tui.tsx'), 'status line');
  assert.throws(() => install({ runner: 'opencode', project }), /was not installed by Oathbound/);
  assert.deepEqual(fs.readdirSync(pluginDir), ['tui.tsx']);

  const other = tmp(t);
  install({ runner: 'all', project: other, homeDir: tmp(t) });
  assert.equal(fs.existsSync(path.join(other, '.opencode')), false);
});

const ROUTES = {
  cheap: { model: 'mock/route-c', use: 'mechanical edits and lookups' },
  fast: { model: 'mock/route-a', use: 'small, well specified changes' },
  standard: { model: 'mock/route-s#high', use: 'ordinary implementation work' },
  deep: { model: 'mock/route-b', use: 'architecture and hard debugging' },
};

// Stands in for the Effect schema of the built-in tool: only mapFields and annotate are used.
function schema(fields) {
  return { fields, mapFields: (map) => schema(map(fields)) };
}

function subagentTool() {
  const field = (meta) => ({ meta, annotate: (extra) => field({ ...meta, ...extra }) });
  const input = schema({
    agent: field({ optional: false, description: 'agent' }),
    model: field({ optional: true, description: 'model' }),
  });
  return { id: 'subagent', description: 'Spawns an agent.', input };
}

function toolEditor(tools) {
  return {
    add: (tool) => tools.set(tool.name, tool),
    get: (id) => tools.get(id),
    update: (id, update) => {
      if (!tools.has(id)) return;
      const draft = { ...tools.get(id) };
      update(draft);
      tools.set(id, draft);
    },
  };
}

const callEvent = (input, id = 'c1', extra = {}) => ({
  tool: 'subagent', agent: 'build', sessionID: 's', messageID: 'm', id, input, ...extra,
});
const completed = (event, content = [{ type: 'text', text: 'running' }]) => ({
  ...event, status: 'completed', result: { content, output: { sessionID: 'ses_1' }, metadata: { a: 1 } },
});

async function router(routes = ROUTES) {
  const { createRouter } = await load('index.js');
  const warnings = [];
  return { router: createRouter({ routes, warn: (message) => warnings.push(message) }), warnings };
}

test('routes add an optional route field and a compact list to the subagent tool', async () => {
  const { router: subject, warnings } = await router();
  const original = subagentTool();
  const tools = new Map([['subagent', original]]);
  subject.transform(toolEditor(tools));
  const tool = tools.get('subagent');
  subject.verify([tool]);

  assert.deepEqual(Object.keys(tool.input.fields), ['agent', 'model', 'route']);
  assert.notEqual(tool.input, original.input);
  assert.deepEqual(Object.keys(original.input.fields), ['agent', 'model']);
  const { route, model } = tool.input.fields;
  assert.equal(route.meta.optional, true);
  assert.match(route.meta.description, /Model route name/);
  assert.equal(model, original.input.fields.model);
  assert.deepEqual(model.meta, { optional: true, description: 'model' });
  assert.equal(tool.description.startsWith('Spawns an agent.\n\n'), true);
  assert.match(tool.description, /by task difficulty; omit it for the agent's default model/);
  for (const [name, { use, model }] of Object.entries(ROUTES)) {
    assert.equal(tool.description.includes(`- ${name}: ${use}`), true);
    assert.equal(tool.description.includes(model), false);
  }
  assert.deepEqual(warnings, []);
});

test('a known route becomes the model on a copy of the input, for any subagent', async () => {
  const { router: subject } = await router();
  const input = { agent: 'general', prompt: 'p', route: 'standard', model: '' };
  const event = callEvent(input);
  subject.before(event);
  assert.deepEqual(event.input, { agent: 'general', prompt: 'p', model: 'mock/route-s#high' });
  assert.equal(input.route, 'standard');

  const followUp = callEvent({ agent: 'worker', sessionID: 'ses_1', route: 'deep' });
  subject.before(followUp);
  assert.deepEqual(followUp.input, { agent: 'worker', sessionID: 'ses_1', model: 'mock/route-b' });

  const other = callEvent({ route: 'nope' }, 'c2', { tool: 'shell' });
  subject.before(other);
  assert.deepEqual(other.input, { route: 'nope' });
});

test('unknown, non-string and ambiguous routes are refused', async () => {
  const { router: subject } = await router();
  for (const route of ['nope', 'constructor', '__proto__', 'toString']) {
    assert.throws(() => subject.before(callEvent({ route })), /unknown route.*Valid routes: cheap, fast, standard, deep\./);
  }
  for (const route of [1, false, {}, ['fast']]) {
    assert.throws(() => subject.before(callEvent({ route })), /"route" must be a string/);
  }
  assert.throws(() => subject.before(callEvent({ route: 'fast', model: 'a/b' })), /ambiguous/);
});

test('a missing or empty route leaves the call alone and never keeps an empty field', async () => {
  const { router: subject } = await router();
  for (const route of ['', null, undefined]) {
    const event = callEvent({ agent: 'worker', sessionID: 'ses_1', route });
    subject.before(event);
    assert.deepEqual(event.input, { agent: 'worker', sessionID: 'ses_1' });
    const after = completed(event);
    subject.after(after);
    assert.equal(after.result.content.length, 1);
  }
  const input = { agent: 'worker', model: 'a/b' };
  const event = callEvent(input);
  subject.before(event);
  assert.equal(event.input, input);
});

test('concurrent routed calls report their own requested model once and clean up on error', async () => {
  const { router: subject } = await router();
  const events = ['fast', 'deep', 'cheap'].map((route, index) => {
    const event = callEvent({ agent: 'worker', route }, `c${index}`);
    subject.before(event);
    return event;
  });
  const results = [...events].reverse().map((event) => {
    const after = completed(event);
    subject.after(after);
    return after.result;
  });
  assert.deepEqual(results.map((result) => result.content[1].text), [
    'Route "cheap": requested model mock/route-c.',
    'Route "deep": requested model mock/route-b.',
    'Route "fast": requested model mock/route-a.',
  ]);
  assert.deepEqual(results[0].content[0], { type: 'text', text: 'running' });
  assert.deepEqual(results[0].output, { sessionID: 'ses_1' });
  assert.deepEqual(results[0].metadata, { a: 1 });

  const repeat = completed(events[0]);
  subject.after(repeat);
  assert.equal(repeat.result.content.length, 1);

  const failing = callEvent({ route: 'fast' }, 'c9');
  subject.before(failing);
  subject.after({ ...failing, status: 'error', error: new Error('x') });
  const late = completed(failing);
  subject.after(late);
  assert.equal(late.result.content.length, 1);

  const text = callEvent({ route: 'fast' }, 'c10');
  subject.before(text);
  const after = completed(text, 'plain');
  subject.after(after);
  assert.deepEqual(after.result.content[0], { type: 'text', text: 'plain' });
});

test('an update OpenCode does not apply is warned about once and never throws', async () => {
  const cases = {
    'no subagent tool': [new Map(), () => [], /no subagent tool/],
    'no mapFields': [new Map([['subagent', { ...subagentTool(), input: {} }]]), (tools) => [...tools.values()], /could not be extended/],
    'rejected update': [new Map([['subagent', subagentTool()]]), () => [subagentTool()], /kept the original/],
  };
  for (const [name, [tools, listed, reason]] of Object.entries(cases)) {
    const { router: subject, warnings } = await router();
    subject.transform(toolEditor(tools));
    subject.verify(listed(tools));
    subject.transform(toolEditor(tools));
    subject.verify(listed(tools));
    assert.equal(warnings.length, 1, name);
    assert.match(warnings[0], /model routes are inactive/, name);
    assert.match(warnings[0], reason, name);
  }
});

// The default export reads the files the build places beside it, so stage a minimal copy of them.
async function setupPlugin(t, options, { tools = new Map([['subagent', subagentTool()]]), toolDomain = {}, sessionDomain = {} } = {}) {
  const dir = tmp(t);
  for (const file of ['index.js', 'guard.js', 'secrets.js', 'page.js', 'html.js', 'view.js']) fs.copyFileSync(path.join(ROOT, 'opencode', file), path.join(dir, file));
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  fs.writeFileSync(path.join(dir, 'policy.json'), JSON.stringify({
    binary: 'absent',
    agents: { 'oathbound-x': { guardType: 'oathbound:x', tier: 'haiku', tools: ['read'] } },
    skills: [{ id: 'sk' }],
  }));
  fs.mkdirSync(path.join(dir, 'agents'));
  fs.writeFileSync(path.join(dir, 'agents', 'oathbound-x.md'), '---\ndescription: "d"\nmode: subagent\npermissions: []\n---\nbody\n');
  fs.mkdirSync(path.join(dir, 'skills', 'sk'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'skills', 'sk', 'SKILL.md'), 'skill body');

  const errors = [];
  t.mock.method(console, 'error', (message) => errors.push(message));
  const seen = { hooks: [], session: [], transforms: 0, agents: [], skills: [] };
  const ctx = {
    // The monitor and context rules add their own hooks; test/opencode-monitor.test.cjs and
    // test/opencode-context.test.cjs cover them.
    options: { monitor: false, contextRules: false, ...options },
    tool: {
      hook: async (name, handler) => seen.hooks.push([name, handler]),
      transform: async (callback) => { seen.transforms += 1; callback(toolEditor(tools)); },
      list: async () => [...tools.values()],
      ...toolDomain,
    },
    agent: {
      transform: async (callback) => callback({ get: () => undefined, update: (id) => seen.agents.push(id) && undefined }),
    },
    session: { hook: async (name, handler) => seen.session.push([name, handler]), ...sessionDomain },
    event: { subscribe: async function* () {} },
    permission: { assert: async () => {} },
    skill: { transform: async (callback) => callback({ get: () => undefined, add: (skill) => seen.skills.push(skill.id) }) },
  };
  const { default: plugin } = await import(pathToFileURL(path.join(dir, 'index.js')).href);
  await plugin.setup(ctx);
  return { seen, tools, errors: errors.filter((message) => !/guard binary missing/.test(message)) };
}

const BASE_HOOKS = ['execute.before', 'execute.after', 'execute.before'];
// As OpenCode runs them: each in registration order, until one refuses.
const runBefore = (hooks) => async (event) => {
  for (const [name, handler] of hooks) if (name === 'execute.before') await handler(event);
};

test('setup without routes registers the guard, the secret guard, the page tool and the tool filter', async (t) => {
  const { seen, tools, errors } = await setupPlugin(t, {});
  assert.deepEqual(seen.hooks.map(([name]) => name), BASE_HOOKS);
  assert.deepEqual(seen.session.map(([name]) => name), ['context', 'compaction', 'generate']);
  assert.equal(new Set(seen.session.map(([, handler]) => handler)).size, 1);
  assert.equal(seen.transforms, 1);
  assert.equal(tools.has('oathbound_page'), true);
  assert.deepEqual(seen.agents, ['oathbound-x']);
  assert.deepEqual(seen.skills, ['sk']);
  assert.deepEqual(errors, []);
});

test('a tool filter hook that fails to register does not cost the other two', async (t) => {
  for (const failing of ['context', 'compaction', 'generate']) {
    const registered = [];
    const hook = async (name) => {
      if (name === failing) throw new Error('no hook');
      registered.push(name);
    };
    const { errors } = await setupPlugin(t, {}, { sessionDomain: { hook } });
    assert.deepEqual(registered, ['context', 'compaction', 'generate'].filter((name) => name !== failing));
    assert.equal(errors.length, 1);
    assert.match(errors[0], new RegExp(`the ${failing} tool filter could not be set up \\(no hook\\)`));
  }
});

test('setup with routes registers routing after the guard, which still runs first', async (t) => {
  const { seen, tools, errors } = await setupPlugin(t, { routes: ROUTES });
  assert.deepEqual(seen.hooks.map(([name]) => name), [...BASE_HOOKS, 'execute.before', 'execute.after']);
  assert.equal(seen.transforms, 2);
  assert.equal(Object.hasOwn(tools.get('subagent').input.fields, 'route'), true);
  assert.deepEqual(errors, []);
  const guard = runBefore(seen.hooks);
  await assert.rejects(guard({ tool: 'subagent', agent: 'oathbound-x', input: { route: 'fast' } }), /not available/);
});

test('setup warns when the subagent tool is missing', async (t) => {
  const { errors } = await setupPlugin(t, { routes: ROUTES }, { tools: new Map() });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /inactive, there is no subagent tool/);
});

test('a failure while setting up routes keeps the guard, agents and skills', async (t) => {
  const hooks = [];
  const failingAfter = async (name, handler) => {
    // The first `execute.after` belongs to the secret guard; the second one to the routes.
    if (name === 'execute.after' && hooks.some(([seen]) => seen === name)) throw new Error('no after hook');
    hooks.push([name, handler]);
  };
  const cases = [
    ['list rejects', { list: async () => { throw new Error('boom'); } }, null],
    ['list resolves to a non-array', { list: async () => ({ data: [] }) }, null],
    ['list is missing', { list: undefined }, null],
    ['transform is missing', { transform: undefined }, /model routes could not be set up/],
    ['a hook registration throws', { hook: failingAfter }, /could not be set up \(no after hook\)/],
  ];
  for (const [name, toolDomain, reason] of cases) {
    await t.test(name, async (t) => {
      const { seen, errors } = await setupPlugin(t, { routes: ROUTES }, { toolDomain });
      // Without `transform` the page tool fails too, and reports it on its own.
      const own = errors.filter((message) => !/page tool/.test(message));
      if (reason) {
        assert.equal(own.length, 1);
        assert.match(own[0], reason);
      } else {
        assert.deepEqual(own, []);
      }
      const guard = runBefore(toolDomain.hook ? hooks : seen.hooks);
      await assert.rejects(guard({ tool: 'write', agent: 'oathbound-x', input: {} }), /not available/);
      assert.deepEqual(seen.agents, ['oathbound-x']);
      assert.deepEqual(seen.skills, ['sk']);
    });
  }
});

test('malformed routes disable routing with one error while agents, skills and the guard load', async (t) => {
  const ok = { model: 'a/b', use: 'u' };
  const table = [
    [null, /must be an object/],
    ['fast', /must be an object/],
    [[ok], /must be an object/],
    [{}, /is empty/],
    [{ ' ': ok }, /name is blank/],
    [{ fast: 'a/b' }, /must be an object with/],
    [{ fast: { use: 'u' } }, /needs a "model"/],
    [{ fast: { model: 5, use: 'u' } }, /needs a "model"/],
    [{ fast: { model: 'nomodel', use: 'u' } }, /invalid model "nomodel"/],
    [{ fast: { model: 'a/b' } }, /needs a "use"/],
    [{ fast: { model: 'a/b', use: 3 } }, /needs a "use"/],
    [{ good: ok, bad: { model: 'a/b', use: ' ' } }, /needs a "use"/],
  ];
  for (const [routes, reason] of table) {
    await t.test(JSON.stringify(routes), async (t) => {
      const { seen, errors } = await setupPlugin(t, { routes });
      assert.equal(errors.length, 1);
      assert.match(errors[0], reason);
      assert.match(errors[0], /Model routes are disabled/);
      assert.deepEqual(seen.hooks.map(([name]) => name), BASE_HOOKS);
      assert.equal(seen.transforms, 1);
      assert.deepEqual(seen.agents, ['oathbound-x']);
      assert.deepEqual(seen.skills, ['sk']);
    });
  }
});
