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
  await assert.rejects(call('write'), /not available/);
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
