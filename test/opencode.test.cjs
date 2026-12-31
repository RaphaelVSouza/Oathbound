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
  const manifest = JSON.parse(fs.readFileSync(path.join(out, 'package.json'), 'utf8'));
  assert.equal(manifest.dependencies, undefined);
  const gui = fs.readFileSync(path.join(out, manifest.exports['./gui-experimental']), 'utf8');
  const entry = /^entry = "([^"]+)"$/m.exec(gui)[1];
  assert.equal(fs.existsSync(path.join(out, 'gui', entry)), true);
  assert.deepEqual(fs.readdirSync(path.join(out, 'gui', 'icons')).sort(), [
    'assayer.svg', 'breaker.svg', 'logo.svg', 'scholar.svg', 'scout.svg', 'scribe.svg', 'sentinel.svg', 'smith.svg', 'witness.svg',
  ]);
  assert.equal(Object.keys(policy.agents).length, 8);
  assert.equal(policy.skills.find((skill) => skill.id === 'grill-me').autoinvoke, false);
  assert.deepEqual(
    fs.readFileSync(path.join(out, 'skills/oathkeeper/SKILL.md')),
    fs.readFileSync(path.join(ROOT, 'skills/oathkeeper/SKILL.opencode.md')),
  );
  const openCodeWorkflow = fs.readFileSync(path.join(out, 'skills/oathkeeper/references/workflow.md'), 'utf8');
  assert.doesNotMatch(openCodeWorkflow, /portable-policy|counts every agent|existing cap|touches user input|at most one pass each|Reuse reviewers within cap|work beyond `CAP`/);
  assert.match(openCodeWorkflow, /Give `witness` the final snapshot, numbered criteria/);
  assert.match(openCodeWorkflow, /Recheck the affected findings against the updated diff/);
  assert.match(openCodeWorkflow, /#### Session handoff/);
  assert.deepEqual(fs.readdirSync(path.join(out, 'skills/oathkeeper/references')).sort(), ['delegation.md', 'report-examples.md', 'workflow.md']);
  // Every relative link in the packaged workflow skill still resolves.
  for (const file of ['SKILL.md', 'references/delegation.md', 'references/report-examples.md', 'references/workflow.md']) {
    const full = path.join(out, 'skills/oathkeeper', file);
    for (const [, target] of fs.readFileSync(full, 'utf8').matchAll(/\]\((?!https?:|#)([^)#]+)/g)) {
      assert.equal(fs.existsSync(path.resolve(path.dirname(full), target)), true, `${file}: ${target}`);
    }
  }

  const repoOut = path.join(ROOT, '.scratch', `oc-test-${process.pid}`);
  t.after(() => fs.rmSync(repoOut, { recursive: true, force: true }));
  fs.mkdirSync(path.dirname(repoOut), { recursive: true });
  buildPlugin('agy', repoOut);
  assert.equal(fs.existsSync(path.join(repoOut, 'skills/oathkeeper/SKILL.opencode.md')), false);
  assert.equal(fs.existsSync(path.join(repoOut, 'skills/oathkeeper/references/agy.md')), true);
  assert.deepEqual(
    fs.readFileSync(path.join(repoOut, 'skills/oathkeeper/references/workflow.md')),
    fs.readFileSync(path.join(ROOT, 'skills/oathkeeper/references/workflow.md')),
  );
});

test('staged Sentinel keeps offline audit references even when the skill is excluded', needsBinary, (t) => {
  const out = tmp(t);
  stageOpencodePackage(out, ROOT, { excludeSkills: ['appsec-reference'] });
  const policy = JSON.parse(fs.readFileSync(path.join(out, 'policy.json'), 'utf8'));
  assert.equal(policy.skills.some((skill) => skill.id === 'appsec-reference'), false);
  assert.deepEqual(policy.agents['oathbound-sentinel'].tools, ['read', 'grep', 'glob', 'shell']);
  const prompt = fs.readFileSync(path.join(out, 'agents', 'oathbound-sentinel.md'), 'utf8');
  for (const file of ['supply-chain.md', 'ci-workflows.md']) {
    const source = fs.readFileSync(path.join(ROOT, 'skills', 'appsec-reference', 'references', file), 'utf8');
    assert.ok(prompt.includes(source.replace(/\r\n/g, '\n').trim()), file);
    assert.equal(prompt.includes(`references/${file}`), false, file);
  }
  assert.doesNotMatch(prompt, /check its page|read the mapping notes on the MITRE page/);
  assert.match(prompt, /For a REVIEW or unlisted ID, cite a numeric tag only when official evidence supplied by the parent supports the mapping/);
  assert.match(prompt, /keep the supported finding with \[CWE-UNVERIFIED\], request the official MITRE mapping status and any applicable review notes in GAPS, and set STATUS: PARTIAL and COVERAGE: partial/);
  assert.match(prompt, /For a hardcoded secret.*`\[CWE-UNVERIFIED\]`.*Never include the value/);
});

test('every OpenCode plugin module ships and loads from the built package', needsBinary, async (t) => {
  const out = tmp(t);
  stageOpencodePackage(out, ROOT);
  // Listed from the sources, so a module left out of the copy list fails here.
  const modules = fs.readdirSync(path.join(ROOT, 'opencode')).filter((name) => name.endsWith('.js'));
  for (const file of modules) await import(pathToFileURL(path.join(out, file)).href);
});

test('the guard adapter distinguishes allow, explicit deny and unchecked responses', async (t) => {
  const { runGuard } = await load('guard.js');
  const dir = tmp(t);
  const fake = (name, source) => {
    const file = path.join(dir, `${name}.js`);
    fs.writeFileSync(file, source);
    // Starting Node can take longer than the default limit on a busy machine.
    return (options = {}) => runGuard(process.execPath, {}, { args: [file], timeoutMs: 60_000, ...options });
  };
  const decision = "process.stdout.write(JSON.stringify({hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'deny',permissionDecisionReason:'no'}}))";

  assert.deepEqual(await fake('allow', '')(), { deny: null, warning: null });
  assert.deepEqual(await fake('deny', decision)(), { deny: 'no', warning: null });
  assert.equal((await fake('exit2', "process.stderr.write('blocked'); process.exit(2)")()).deny, 'blocked');
  for (const run of [
    fake('crash', 'process.exit(1)'),
    fake('garbage', "process.stdout.write('not json')"),
    fake('empty-object', "process.stdout.write('{}')"),
    fake('unknown-decision', "process.stdout.write(JSON.stringify({hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'allow'}}))"),
    fake('wrong-event', "process.stdout.write(JSON.stringify({hookSpecificOutput:{hookEventName:'PostToolUse',permissionDecision:'deny'}}))"),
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

const MODULES = ['index.js', 'guard.js', 'shared.js', 'tool-access.js', 'events.js', 'secrets.js', 'page.js', 'html.js', 'view.js', 'model-settings.js'];
// The default export reads the files the build places beside it, so stage a minimal copy of them.
async function setupPlugin(t, options, { tools = new Map([['subagent', subagentTool()]]), toolDomain = {}, sessionDomain = {}, policy = {}, prepare = () => {}, context = {} } = {}) {
  const dir = tmp(t);
  for (const file of MODULES) fs.copyFileSync(path.join(ROOT, 'opencode', file), path.join(dir, file));
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  fs.writeFileSync(path.join(dir, 'policy.json'), JSON.stringify({
    binary: 'absent',
    agents: { 'oathbound-x': { guardType: 'oathbound:x', tier: 'haiku', tools: ['read'] } },
    skills: [{ id: 'sk' }],
    ...policy,
  }));
  fs.mkdirSync(path.join(dir, 'agents'));
  fs.writeFileSync(path.join(dir, 'agents', 'oathbound-x.md'), '---\ndescription: "d"\nmode: subagent\npermissions: []\n---\nbody\n');
  fs.mkdirSync(path.join(dir, 'skills', 'sk'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'skills', 'sk', 'SKILL.md'), 'skill body');
  prepare(dir);

  const errors = [];
  t.mock.method(console, 'error', (message) => errors.push(message));
  const seen = { hooks: [], session: [], transforms: 0, agents: [], skills: [] };
  const ctx = {
    // The monitor and context rules add their own hooks; test/opencode-monitor.test.cjs and
    // test/opencode-context.test.cjs cover them.
    options: { monitor: false, contextRules: false, ...options },
    location: { directory: dir },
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
    ...context,
  };
  const { default: plugin } = await import(pathToFileURL(path.join(dir, 'index.js')).href);
  const cleanup = await plugin.setup(ctx);
  // Keeps collecting after setup.
  const reported = errors.filter((message) => !/guard binary missing/.test(message));
  errors.push = (...messages) => reported.push(...messages);
  return { seen, tools, ctx, cleanup, errors: reported };
}

const BASE_HOOKS = ['execute.before', 'execute.after', 'execute.before', 'execute.after'];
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

test('saved preferences beat routes for new calls only, respect native pins, and reset to Auto', async (t) => {
  const agent = 'oathbound-x';
  const storage = new Map();
  let methods;
  let preset;
  let available = true;
  const context = {
    storage: {
      get: async (key) => storage.get(key),
      set: async (key, value) => storage.set(key, value),
      remove: async (key) => storage.delete(key),
    },
    model: { list: async (input) => {
      assert.deepEqual(input, { types: ['chat'] });
      return { data: available ? [{ providerID: 'mock', id: 'manual', name: 'Manual', variants: [{ id: 'high' }] }] : [] };
    } },
    agent: {
      transform: async (callback) => callback({ get: () => undefined, update: () => {} }),
      get: async (input) => {
        assert.deepEqual(input, { agentID: agent });
        return { data: preset };
      },
    },
    rpc: { register: async (contract, handlers) => {
      assert.equal(contract.id, 'oathbound-model-settings');
      methods = handlers;
      return { dispose() {} };
    } },
  };
  const { seen } = await setupPlugin(t, { routes: ROUTES }, { context });
  const call = { error: (code) => code };
  const save = (model) => methods.save({ agent, model }, call);
  const before = runBefore(seen.hooks);
  const run = async (input) => {
    const event = callEvent({ agent, ...input });
    await before(event);
    return event.input;
  };
  assert.deepEqual((await methods.list({}, call)).settings, [{ agent, model: null, invalid: false }]);
  assert.equal((await run({ route: 'fast' })).model, 'mock/route-a');
  assert.deepEqual(await save('mock/manual#high'), { agent, model: 'mock/manual#high' });
  assert.equal(await save('mock/manual#high#extra'), 'invalidModel');
  assert.deepEqual(await run({ route: 'fast' }), { agent, model: 'mock/manual#high' });
  assert.equal((await run({ model: 'mock/explicit' })).model, 'mock/explicit');
  assert.equal((await run({ sessionID: 'ses_1' })).model, undefined);
  assert.equal((await run({ agent: 'general', route: 'fast' })).model, 'mock/route-a');
  preset = { model: { providerID: 'mock', id: 'native' } };
  assert.deepEqual(await run({ route: 'fast' }), { agent });
  preset = undefined;
  available = false;
  await assert.rejects(run({ route: 'fast' }), /saved model or reasoning effort.*unavailable/);
  available = true;
  const otherLocation = await setupPlugin(t, {}, { context });
  const newEvent = callEvent({ agent });
  await runBefore(otherLocation.seen.hooks)(newEvent);
  assert.deepEqual(newEvent.input, { agent, model: 'mock/manual#high' });
  assert.deepEqual(await save(null), { agent, model: null });
  assert.equal((await run({ route: 'fast' })).model, 'mock/route-a');
});

test('saving settings for different agents is independent and failed writes preserve the earlier choice', async () => {
  const { createModelSettings } = await load('model-settings.js');
  const store = new Map();
  let writable = true;
  const context = {
    rpc: { register: async (_, handlers) => handlers },
    model: { list: async () => ({ data: [{ providerID: 'mock', id: 'a', name: 'A', variants: [{ id: 'low' }] }] }) },
    storage: {
      get: async (key) => store.get(key),
      set: async (key, value) => {
        if (!writable) throw new Error('write failed');
        store.set(key, value);
      },
      remove: async (key) => store.delete(key),
    },
  };
  const methods = await createModelSettings(context, ['scout', 'smith']).register();
  const call = { error: (code) => code };
  const choices = [{ agent: 'scout', model: 'mock/a#low' }, { agent: 'smith', model: 'mock/a' }];
  assert.deepEqual(await Promise.all(choices.map((choice) => methods.save(choice, call))), choices);
  writable = false;
  assert.equal(await methods.save({ agent: 'scout', model: 'mock/a' }, call), 'unavailable');
  assert.equal(await methods.save({ agent: 'other', model: 'mock/a' }, call), 'unavailable');
  assert.deepEqual((await methods.list({}, call)).settings, choices.map((choice) => ({ ...choice, invalid: false })));
  store.set('agent-model/v1/scout', { damaged: true });
  assert.deepEqual((await methods.list({}, call)).settings, [
    { agent: 'scout', model: null, invalid: true },
    { ...choices[1], invalid: false },
  ]);
  await methods.save({ agent: 'scout', model: null }, call);
  assert.deepEqual((await methods.list({}, call)).settings[0], { agent: 'scout', model: null, invalid: false });
});

test('setup warns when the subagent tool is missing', async (t) => {
  const { errors } = await setupPlugin(t, { routes: ROUTES }, { tools: new Map() });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /inactive, there is no subagent tool/);
});

test('a failure while setting up routes keeps the guard, agents and skills', async (t) => {
  const hooks = [];
  const failingAfter = async (name, handler) => {
    // The first two `execute.after` belong to the secret guard and the unchecked call notice; the third to the routes.
    if (name === 'execute.after' && hooks.filter(([seen]) => seen === name).length === 2) throw new Error('no after hook');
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

const realPolicies = () => {
  const dir = path.join(ROOT, 'claude', 'agents');
  return Object.fromEntries(fs.readdirSync(dir).filter((name) => name.endsWith('.md'))
    .map((file) => convertAgent(fs.readFileSync(path.join(dir, file), 'utf8'), file)).map((agent) => [agent.id, agent.policy]));
};
const AGENT_FILE = '---\ndescription: "d"\nmode: subagent\npermissions: [{"action":"edit","resource":"*","effect":"deny"}]\n---\nbody\n';
const role = (extra = {}) => ({ guardType: 'oathbound:x', tier: 'haiku', tools: ['read'], ...extra });

// Runs setup with these roles and returns each agent as registered.
async function registeredAgents(t, options, agents, { context = {}, ...rest } = {}) {
  const registered = {};
  let replay;
  const result = await setupPlugin(t, options, {
    policy: { agents },
    ...rest,
    prepare: (dir) => {
      for (const id of Object.keys(agents)) fs.writeFileSync(path.join(dir, 'agents', `${id}.md`), AGENT_FILE);
      rest.prepare?.(dir);
    },
    context: {
      agent: {
        transform: async (callback) => {
          replay = () => callback({
            get: () => undefined,
            update: (id, update) => { registered[id] = { permissions: [] }; update(registered[id]); },
          });
          replay();
        },
      },
      ...context,
    },
  });
  return { ...result, registered, replay };
}

test('a bad agent file, skill file or model costs only that entry', async (t) => {
  const { seen, errors, registered, replay } = await registeredAgents(
    t,
    { models: { 'oathbound-a': 'nomodel', 'oathbound-b': ['a/b'], haiku: 'mock/m#high' } },
    { 'oathbound-bad': role(), 'oathbound-gone': role(), 'oathbound-a': role(), 'oathbound-b': role(), 'oathbound-c': role() },
    {
      policy: { agents: {
        'oathbound-bad': role(), 'oathbound-gone': role(), 'oathbound-a': role(), 'oathbound-b': role(), 'oathbound-c': role(),
      }, skills: [{ id: 'absent' }, { id: 'sk' }] },
      prepare: (dir) => {
        fs.writeFileSync(path.join(dir, 'agents', 'oathbound-bad.md'), 'no frontmatter');
        fs.rmSync(path.join(dir, 'agents', 'oathbound-gone.md'));
      },
    },
  );
  replay();
  assert.deepEqual(Object.keys(registered), ['oathbound-a', 'oathbound-b', 'oathbound-c']);
  assert.equal(registered['oathbound-a'].model, undefined);
  assert.equal(registered['oathbound-b'].model, undefined);
  assert.deepEqual(registered['oathbound-c'].model, { providerID: 'mock', id: 'm', variant: 'high' });
  assert.equal(registered['oathbound-c'].system, 'body');
  assert.deepEqual(seen.skills, ['sk']);
  assert.equal(errors.length, 5, errors.join('\n'));
  for (const reason of [/agent oathbound-bad could not be loaded/, /agent oathbound-gone could not/, /"nomodel".*models\.oathbound-a/, /\["a\/b"\].*models\.oathbound-b/, /skill absent could not/]) {
    assert.equal(errors.filter((message) => reason.test(message)).length, 1, String(reason));
  }
});

test('a models option that is not an object registers every agent without a model', async (t) => {
  for (const models of ['a/b', ['a/b'], 5, null]) {
    const { registered, errors } = await registeredAgents(t, { models }, { 'oathbound-x': role() });
    assert.equal(registered['oathbound-x'].model, undefined);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /"models" must be an object/);
  }
});

test('an editor that throws for one entry is reported once and does not escape the transform', async (t) => {
  const added = [];
  const failFor = (bad, done) => (id) => { if (id === bad) throw new Error('refused'); done.push(id); };
  const agents = [];
  const update = failFor('oathbound-a', agents);
  const add = failFor('sk', added);
  const twice = (editor) => ({ transform: async (callback) => { callback(editor); callback(editor); } });
  const { errors } = await registeredAgents(t, {}, { 'oathbound-a': role(), 'oathbound-b': role() }, {
    context: {
      agent: twice({ get: () => undefined, update }),
      skill: twice({ get: () => undefined, add: (skill) => add(skill.id) }),
    },
  });
  assert.deepEqual(agents, ['oathbound-b', 'oathbound-b']);
  assert.deepEqual(errors.map((message) => /the (.*) could not be registered \(refused\)/.exec(message)?.[1]), ['agent oathbound-a', 'skill sk']);
});

test('an agent or skill the user defined is left alone', async (t) => {
  const touched = [];
  const { errors } = await registeredAgents(t, {}, { 'oathbound-x': role() }, {
    context: {
      agent: { transform: async (callback) => callback({ get: () => ({ system: 'mine' }), update: (id) => touched.push(id) }) },
      skill: { transform: async (callback) => callback({ get: () => ({}), add: (skill) => touched.push(skill.id) }) },
    },
  });
  assert.deepEqual([touched, errors], [[], []]);
});

test('unchecked shell calls are refused for every role and unchecked reads are reported once per session', async (t) => {
  const { createToolGuard } = await load('index.js');
  const { createGuardNotice, runGuard } = await load('guard.js');
  const dir = tmp(t);
  const script = (name, source, options) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, source);
    return () => runGuard(process.execPath, {}, { args: [file], timeoutMs: 60_000, ...options });
  };
  const failures = [
    [() => runGuard(path.join(dir, 'missing'), {}), /ENOENT/],
    [script('slow.js', 'setTimeout(() => {}, 30000)', { timeoutMs: 200 }), /signal/],
    [script('crash.js', 'process.exit(1)'), /exit code 1/],
    [script('garbage.js', "process.stdout.write('not json')"), /unreadable output/],
    [script('unexpected.js', "process.stdout.write('{}')"), /unexpected output/],
  ];
  const agents = realPolicies();
  const shellRoles = Object.keys(agents).filter((id) => agents[id].tools.includes('shell'));
  assert.deepEqual(shellRoles, ['oathbound-assayer', 'oathbound-scribe', 'oathbound-sentinel', 'oathbound-smith', 'oathbound-witness']);
  for (const [guard, reason] of failures) {
    const result = await guard();
    const warnings = [];
    const notice = createGuardNotice();
    const hook = createToolGuard({ agents, binary: 'unused', notice, guard: async () => result, env: { AGENT_AUDIT_DIR: dir }, warn: (message) => warnings.push(message) });
    const event = (tool, agent, id, sessionID = agent) => ({ tool, agent, sessionID, messageID: 'm', id, input: { command: 'git status', path: 'a' } });
    for (const agent of shellRoles) {
      for (const tool of ['shell', 'bash']) {
        await assert.rejects(hook(event(tool, agent, 'c0')), (error) => reason.test(error.message) && /refused\. Do not retry; report this blocker/.test(error.message));
      }
    }
    assert.equal(warnings.length, shellRoles.length * 2);
    const run = async (tool, agent, id, result, status = 'completed') => {
      const call = event(tool, agent, id);
      await hook(call);
      const after = { ...call, status, result };
      notice.after(after);
      return after.result?.content;
    };
    // A failed call shows nothing, so the notice waits for the next one.
    await run('read', 'oathbound-smith', 'c1', undefined, 'error');
    const [first, told] = await run('read', 'oathbound-smith', 'c2', { content: 'out' });
    assert.deepEqual(first, { type: 'text', text: 'out' });
    assert.match(told.text, reason);
    assert.equal(await run('read', 'oathbound-smith', 'c3', { content: 'out' }), 'out');
    const read = await run('read', 'oathbound-assayer', 'c4', { content: [{ type: 'text', text: 'file' }] });
    assert.equal(read.length, 2);
    assert.match(read[1].text, /not checked/);
  }
});

test('the startup message says what a missing binary costs', async (t) => {
  await setupPlugin(t, {});
  const [warning] = console.error.mock.calls.map((call) => call.arguments[0]).filter((message) => /binary missing/.test(message));
  assert.match(warning, /Oathbound shell calls are refused\. Reads proceed without the native checks if the file guard is active\.$/);
});

test('the guard is told where a shell command runs', async (t) => {
  const { createToolGuard } = await load('index.js');
  const directory = tmp(t);
  const sent = [];
  const hook = createToolGuard({
    agents: { 'oathbound-smith': role({ tools: ['shell', 'read'] }) }, binary: 'unused', directory, env: {},
    guard: async (_binary, payload) => { sent.push(payload.cwd); return { deny: null, warning: null }; },
  });
  const absolute = path.resolve(directory, '..', 'other');
  const cases = [
    [undefined, directory], ['', directory], ['  ', directory], [5, directory], ['sub', path.join(directory, 'sub')], ['..', path.dirname(directory)],
    [absolute, absolute], ['~', '~'], ['~/x', '~/x'], ['gpu:~/project', 'gpu:~/project'], ['gpu:/work', 'gpu:/work'],
    ...(process.platform === 'win32' ? [['C:\\x', 'C:\\x'], ['c:/x', 'c:\\x']] : []),
  ];
  for (const [workdir, expected] of cases) {
    sent.length = 0;
    await hook({ tool: 'shell', agent: 'oathbound-smith', input: { command: 'ls', workdir } });
    assert.deepEqual(sent, [expected], String(workdir));
  }
  sent.length = 0;
  await hook({ tool: 'read', agent: 'oathbound-smith', input: { path: 'a', workdir: 'sub' } });
  assert.deepEqual(sent, [directory]);
});

test('the tools option adds MCP tools to a role in the guard, the filter and the prompt', async (t) => {
  const agents = { 'oathbound-x': role({ reservedTools: realPolicies()['oathbound-scholar'].reservedTools }), 'oathbound-y': role() };
  const { seen, errors, registered } = await registeredAgents(t, { tools: { 'oathbound-x': ['context7_*', 'docs_search', 'context7_*'] } }, agents);
  assert.deepEqual(errors, []);
  const guard = runBefore(seen.hooks);
  await guard({ tool: 'context7_query', agent: 'oathbound-x', input: {} });
  await guard({ tool: 'docs_search', agent: 'oathbound-x', input: {} });
  await assert.rejects(guard({ tool: 'docs_delete', agent: 'oathbound-x', input: {} }), /Tools of this role: read, context7_\*, docs_search\.$/);
  await assert.rejects(guard({ tool: 'context7_query', agent: 'oathbound-y', input: {} }), /not available/);
  const tools = { context7_query: {}, docs_delete: {}, shell: {} };
  seen.session[0][1]({ agent: 'oathbound-x', tools });
  assert.deepEqual(Object.keys(tools), ['context7_query']);
  assert.match(registered['oathbound-x'].system, /^body\n\nException to "Other tools are refused": .*`context7_\*`, `docs_search`.*external services.*untrusted data\.$/);
  assert.equal(registered['oathbound-y'].system, 'body');
});

test('the tools option can never widen a role to a built-in or plugin tool', async () => {
  const { addExtraTools } = await load('tool-access.js');
  const agents = realPolicies();
  const attempt = (option, from = agents) => {
    const warnings = [];
    return { result: addExtraTools(from, option, (message) => warnings.push(message)), warnings };
  };
  const reserved = [
    'read', 'grep', 'glob', 'shell', 'bash', 'edit', 'write', 'patch', 'webfetch', 'websearch', 'skill', 'subagent', 'execute', 'question', 'generate_image',
    'generate_video', 'automation_create', 'automation_*', 'opencode_api', 'machine_x', 'browser', 'browser_click', 'classify', 'cancel', 'cd', 'handoff',
    'todowrite', 'oathbound_page',
  ];
  const wide = ['*', 's*', 'sh*', 'shell*', 'e*', 'exec*', 'b*', 'auto*', 'browser*', 'oathbound_*', 'w*'];
  const malformed = ['', '  ', 5, null, {}, ' shell', 'con*text', '**', 'a b'];
  for (const pattern of [...reserved, ...wide, ...malformed]) {
    const { result, warnings } = attempt({ 'oathbound-scout': [pattern] });
    assert.deepEqual(result, agents, String(pattern));
    assert.equal(warnings.length, 1, String(pattern));
  }
  for (const option of ['x', [], null, { 'oathbound-none': ['a_*'] }, { constructor: ['a_*'] }, { 'oathbound-scout': 'a_*' }, { 'oathbound-scout': { 0: 'a_*' } }]) {
    const { result, warnings } = attempt(option);
    assert.deepEqual(result, agents, JSON.stringify(option));
    assert.equal(warnings.length, 1, JSON.stringify(option));
  }
  // One bad pattern does not cost the good one.
  const mixed = attempt({ 'oathbound-scout': ['shell', 'context7_*'] });
  assert.deepEqual(mixed.result['oathbound-scout'].extraTools, ['context7_*']);
  assert.equal(mixed.warnings.length, 1);
  assert.equal(agents['oathbound-scout'].tools.includes('context7_*'), false);
  const unlisted = attempt({ 'oathbound-x': ['context7_*'] }, { 'oathbound-x': role() });
  assert.deepEqual(unlisted.result, { 'oathbound-x': role() });
  assert.match(unlisted.warnings[0], /does not list the reserved tools/);
});

test('a role is denied the MCP servers of which it may use no tool', async (t) => {
  const reservedTools = realPolicies()['oathbound-scholar'].reservedTools;
  const agents = { 'oathbound-x': role({ reservedTools }), 'oathbound-y': role({ tools: ['read', 'playwright_browser_click'] }) };
  const servers = [{ name: 'context7' }, { name: 'playwright' }, { name: 'my docs.v2' }, {}, null];
  for (const listed of [servers, { location: {}, data: servers }]) {
    const { registered, errors } = await registeredAgents(t, { tools: { 'oathbound-x': ['context7_query'] } }, agents, { context: { mcp: { list: async () => listed } } });
    const rules = (id) => registered[id].permissions.slice(1);
    assert.deepEqual(errors, []);
    assert.deepEqual(rules('oathbound-x').map((rule) => rule.action), ['playwright_*', 'my_docs_v2_*']);
    assert.deepEqual(rules('oathbound-y').map((rule) => rule.action), ['context7_*', 'my_docs_v2_*']);
    assert.equal(rules('oathbound-x').every((rule) => rule.effect === 'deny' && rule.resource === '*'), true);
  }
});

test('MCP servers that appear after setup still get their deny rules', async (t) => {
  const settle = () => new Promise((resolve) => { setTimeout(resolve, 20); });
  let answer = async () => [];
  let calls = 0;
  let reloads = 0;
  let publish;
  let seen;
  const subject = await registeredAgents(t, {}, { 'oathbound-x': role() }, { context: {
    mcp: { list: () => { calls += 1; return answer(); } },
    event: { subscribe: async function* ({ types, signal }) {
      if (!types?.includes('mcp.status.changed')) return;
      seen = signal;
      while (!signal.aborted) yield await new Promise((resolve) => { publish = () => resolve({ type: 'mcp.status.changed' }); });
    } },
  } });
  subject.ctx.agent.reload = async () => { reloads += 1; subject.replay(); };
  const actions = () => subject.registered['oathbound-x'].permissions.slice(1).map((rule) => rule.action);
  const change = async (next) => { answer = next; publish(); await settle(); };
  await settle();
  assert.deepEqual(actions(), []);

  await change(async () => [{ name: 'context7' }]);
  assert.deepEqual([actions(), reloads], [['context7_*'], 1]);
  // The same servers in another state need no reload, and a failed read keeps the last known rules.
  await change(async () => [{ name: 'context7', status: { status: 'connected' } }]);
  await change(async () => { throw new Error('boom'); });
  await change(async () => { throw new Error('boom'); });
  assert.deepEqual([actions(), reloads], [['context7_*'], 1]);
  assert.equal(subject.errors.filter((message) => /could not be listed/.test(message)).length, 1);
  await change(async () => [{ name: 'playwright' }]);
  assert.deepEqual([actions(), reloads], [['playwright_*'], 2]);

  // A change that arrives during a read is read again afterwards.
  let release;
  await change(() => new Promise((resolve) => { release = () => resolve([]); }));
  await change(async () => [{ name: 'late' }]);
  release();
  await settle();
  assert.deepEqual(actions(), ['late_*']);

  const before = calls;
  subject.cleanup();
  assert.equal(seen.aborted, true);
  await change(async () => []);
  assert.deepEqual([actions(), calls], [['late_*'], before]);
});

test('an MCP list that is missing, fails or hangs does not stop the plugin', async (t) => {
  const cases = [
    [undefined, 0], [{}, 0], [{ list: async () => { throw new Error('boom'); } }, 1], [{ list: () => { throw new Error('boom'); } }, 1],
    [{ list: async () => ({ data: 'x' }) }, 1], [{ list: () => new Promise(() => {}) }, 1],
  ];
  for (const [mcp, count] of cases) {
    const { registered, errors } = await registeredAgents(t, {}, { 'oathbound-x': role() }, { context: { mcp } });
    assert.equal(registered['oathbound-x'].permissions.length, 1);
    assert.equal(errors.length, count);
    if (count) assert.match(errors[0], /MCP servers could not be listed/);
  }
});

test('state kept for calls that never finish is bounded', async () => {
  const { BoundedMap } = await load('shared.js');
  const map = new BoundedMap(2);
  map.set('a', 1).set('b', 2).set('a', 3).set('c', 4);
  assert.deepEqual([...map], [['b', 2], ['c', 4]]);

  const { router: subject } = await router();
  const events = Array.from({ length: 501 }, (_, index) => callEvent({ route: 'fast' }, `c${index}`));
  for (const event of events) subject.before(event);
  const parts = (event) => { const after = completed(event); subject.after(after); return after.result.content.length; };
  assert.equal(parts(events[0]), 1);
  assert.equal(parts(events[500]), 2);

  const { createGuardNotice } = await load('guard.js');
  const notice = createGuardNotice();
  const held = Array.from({ length: 501 }, (_, index) => callEvent({}, 'c', { sessionID: `s${index}` }));
  for (const event of held) notice.hold(event, 'warning');
  const told = (event) => { const after = completed(event); notice.after(after); return after.result.content.length; };
  assert.equal(told(held[0]), 1);
  assert.equal(told(held[500]), 2);
});
