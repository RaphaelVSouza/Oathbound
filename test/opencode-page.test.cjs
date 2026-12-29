'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { convertAgent } = require('../tools/opencode-package.cjs');

const ROOT = path.resolve(__dirname, '..');
const load = (file) => import(pathToFileURL(path.join(ROOT, 'opencode', file)).href);

// A copy of the renderer in OpenCode 2.7.0 tool/plugin/grep.ts: the reference for the filtered result.
function nativeGrep(matches, truncated, maxBytes = 50 * 1024, directory = '.') {
  const notice = (shown) => `(Results are truncated: showing first ${shown} results. Consider using a more specific path or pattern.)`;
  const note = (match) => {
    const count = match.submatches?.length ?? 0;
    if (count < 2 || match.text.length <= 2000) return '';
    return ` (${count < 100 ? count : `${count}+`} matches, showing the first)`;
  };
  const lines = matches.length === 0 ? ['No matches found'] : [`Found ${matches.length} matches`];
  const budget = maxBytes - Buffer.byteLength(`\n\n${notice(matches.length)}`);
  let bytes = Buffer.byteLength(lines[0]);
  let current = '';
  let shown = 0;
  for (const match of matches) {
    const file = path.resolve(directory, match.entry.path);
    const next = current === file ? [] : [...(current ? [''] : []), `${file}:`];
    next.push(`  Line ${match.line}${note(match)}: ${match.text}`);
    const size = next.reduce((total, line) => total + Buffer.byteLength(line) + 1, 0);
    if (bytes + size > budget) break;
    bytes += size;
    lines.push(...next);
    current = file;
    shown += 1;
  }
  const cut = truncated || shown < matches.length;
  if (cut) lines.push('', notice(shown));
  return { content: lines.join('\n'), metadata: { matches: matches.length, truncated: cut } };
}

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oathbound-page-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('env files are recognised in any spelling, and through links', async (t) => {
  const { isSecretPath } = await load('secrets.js');
  const dir = tmp(t);
  const secret = [
    '.env', '.ENV', '.Env.Local', 'a/b/.env.production', 'a\\b\\.env', 'C:\\x\\.env', '.env::$DATA', '.env:stream', '.env. ', '.env ',
    'local:.env', '.env/', '.env.example.local', '.env.example:.env',
  ];
  for (const name of secret) assert.equal(isSecretPath(name, dir), true, name);
  for (const name of ['.env.example', '.ENV.Sample', 'x/.env.template', 'env', 'prod.env', 'a/.env/b.txt', '', undefined]) {
    assert.equal(isSecretPath(name, dir), false, String(name));
  }
  fs.writeFileSync(path.join(dir, '.env'), 'x');
  try {
    fs.symlinkSync(path.join(dir, '.env'), path.join(dir, 'notes.txt'), 'file');
  } catch {
    return t.diagnostic('file symlinks are not permitted here; the link case was not checked');
  }
  assert.equal(isSecretPath('notes.txt', dir), true);
});

test('scholar cannot read or grep env files, and grep never reveals that one matched', async (t) => {
  const { createSecretGuard } = await load('secrets.js');
  const dir = tmp(t);
  const guard = createSecretGuard({ directory: dir });
  const event = (tool, input, agent = 'oathbound-scholar') => ({ tool, input, agent, sessionID: 's', messageID: 'm', id: 'c' });
  for (const [tool, input] of [['read', { path: '.env' }], ['grep', { pattern: 'K', path: 'sub/.env.local' }]]) {
    assert.throws(() => guard.before(event(tool, input)), /can hold secrets.*Do not retry/);
  }
  guard.before(event('read', { path: '.env.example' }));
  guard.before(event('read', { path: '.env' }, 'build'));

  const match = (file, line) => ({ entry: { path: file, type: 'file' }, line, text: `MARKER ${file} ${line}` });
  const run = (input, output) => {
    const call = event('grep', input);
    guard.before(call);
    const asked = call.input.limit;
    const after = { ...call, status: 'completed', result: { output, ...nativeGrep(output, false, undefined, dir) } };
    guard.after(after);
    return { asked, ...after.result };
  };
  const mixed = run({ pattern: 'M', include: '*' }, [match('.env', 1), match('a.txt', 2), match('cfg\\.env.local', 3), match('.env.example', 4)]);
  assert.deepEqual(mixed.output.map((entry) => entry.entry.path), ['a.txt', '.env.example']);
  assert.doesNotMatch(mixed.content, /MARKER (?:\.env 1|cfg)/);
  assert.match(mixed.content, /^Found 2 matches\n/);

  // With a limit, hidden matches must not change what is shown or whether the result is truncated.
  const limited = run({ pattern: 'M', limit: 1 }, [match('.env', 1), match('.env', 2), match('a.txt', 2)]);
  const without = run({ pattern: 'M', limit: 1 }, [match('a.txt', 2)]);
  assert.ok(limited.asked > 1000);
  assert.deepEqual(limited.content, without.content);
  assert.deepEqual(limited.metadata, without.metadata);
  assert.deepEqual(run({ pattern: 'M' }, [match('.env', 1)]).content, 'No matches found');
  assert.equal(run({ pattern: 'M', limit: 1 }, [match('a.txt', 1), match('b.txt', 1)]).metadata.truncated, true);

  const unknown = { ...event('grep', {}), status: 'completed', result: { content: 'MARKER' } };
  guard.after(unknown);
  assert.doesNotMatch(unknown.result.content, /MARKER/);
});

test('each role is denied, and not offered, the tools it cannot use', async () => {
  const { createToolFilter } = await load('index.js');
  const agents = {};
  for (const file of fs.readdirSync(path.join(ROOT, 'claude', 'agents')).filter((name) => name.endsWith('.md'))) {
    const agent = convertAgent(fs.readFileSync(path.join(ROOT, 'claude', 'agents', file), 'utf8'), file);
    agents[agent.id] = agent.policy;
    const denied = JSON.parse(/^permissions: (.*)$/m.exec(agent.markdown)[1]).map((rule) => rule.action);
    for (const action of ['automation_*', 'opencode_*', 'classify', 'browser', 'browser_*']) assert.ok(denied.includes(action), `${file} ${action}`);
    const wildcard = (pattern) => new RegExp(`^${pattern.replaceAll('*', '.*')}$`);
    for (const tool of agent.policy.tools) {
      const permission = { patch: 'edit', write: 'edit' }[tool] ?? tool;
      assert.equal(denied.some((pattern) => wildcard(pattern).test(permission)), false, `${file} would lose ${tool}`);
    }
    assert.equal(denied.includes('webfetch'), agent.id !== 'oathbound-scholar', file);
  }
  assert.ok(agents['oathbound-breaker'].tools.includes('playwright_browser_click'));

  const filter = createToolFilter({ agents, ownTools: ['own_tool'] });
  const offered = (agent) => {
    const tools = Object.fromEntries(['read', 'grep', 'shell', 'websearch', 'own_tool', 'automation_create', 'opencode_api', 'classify',
      'browser', 'some_mcp_delete', 'playwright_browser_click'].map((name) => [name, {}]));
    filter({ agent, tools });
    return Object.keys(tools);
  };
  assert.deepEqual(offered('oathbound-scholar'), ['read', 'grep', 'websearch']);
  assert.deepEqual(offered('oathbound-assayer'), ['read', 'grep', 'shell']);
  assert.deepEqual(offered('oathbound-breaker'), ['read', 'grep', 'playwright_browser_click']);
  assert.equal(offered('build').includes('own_tool'), false);
  assert.equal(offered('build').length, 10);
  assert.equal(offered('constructor').length, 10);
});

const spellings = (name) => [
  name, name.toUpperCase(), `a/b/${name}`, `a\\b\\${name}`, `${name}.`, `${name} `, `${name}::$DATA`, `${name}:stream`,
];
const assertSecret = async (names, expected) => {
  const { isSecretPath } = await load('secrets.js');
  for (const name of names) assert.equal(isSecretPath(name, ROOT), expected, name);
};

test('.npmrc is a credential file', async () => {
  await assertSecret(spellings('.npmrc'), true);
  await assertSecret(['npmrc', '.npmrc.example', '.npmrc-notes', 'a/.npmrc/b.txt'], false);
});

test('.envrc is a credential file', async () => {
  await assertSecret(spellings('.envrc'), true);
  await assertSecret(['envrc', '.envrc.example', 'a.envrc'], false);
});

test('.dev.vars and its per-environment forms are credential files, its shareable variants are not', async () => {
  await assertSecret([...spellings('.dev.vars'), '.dev.vars.production', '.Dev.Vars.Staging', '.dev.vars.example.local'], true);
  await assertSecret(['.dev.vars.example', '.DEV.VARS.Sample', 'x/.dev.vars.template', 'dev.vars', '.dev.varsity', '.dev'], false);
});

test('.git is refused at any depth, as a directory or a file, and its neighbours are not', async () => {
  await assertSecret([
    ...spellings('.git'), '.git/config', '.Git/HEAD', 'a/b/.git/hooks/x', 'a\\.git\\config', '.git./config', '.git /config',
    '.git::$INDEX_ALLOCATION/config', 'src/../.git/config',
  ], true);
  await assertSecret(['.github/workflows/ci.yml', '.gitignore', '.gitattributes', '.gitmodules', 'a/.gitkeep', 'x.git/config', 'git/config', '.git/../a.txt'], false);
});

test('credential files and .git are recognised through links, and only inside the project', async (t) => {
  const { isSecretPath } = await load('secrets.js');
  const base = tmp(t);
  const project = path.join(base, '.git', 'project');
  fs.mkdirSync(path.join(project, 'sub', '.git'), { recursive: true });
  fs.writeFileSync(path.join(project, 'a.txt'), 'x');
  // The project itself lies under a `.git`, which does not count.
  assert.equal(isSecretPath('a.txt', project), false);
  assert.equal(isSecretPath(path.join(project, 'a.txt'), project), false);
  fs.symlinkSync(path.join(project, 'sub', '.git'), path.join(project, 'meta'), 'junction');
  assert.equal(isSecretPath('meta', project), true);
  fs.writeFileSync(path.join(project, '.npmrc'), 'x');
  try {
    fs.symlinkSync(path.join(project, '.npmrc'), path.join(project, 'notes.txt'), 'file');
  } catch {
    return t.diagnostic('file symlinks are not permitted here; the file link case was not checked');
  }
  assert.equal(isSecretPath('notes.txt', project), true);
});

test('scholar cannot read, grep or glob .git, nor read or grep credential files; other agents can', async (t) => {
  const { before, project } = await boundary(t);
  fs.mkdirSync(path.join(project, '.git'));
  const refusal = /can hold secrets.*Do not retry/;
  for (const tool of ['read', 'grep', 'glob']) {
    for (const target of ['.git', '.git/config', 'src/.git', 'src/.git/x']) {
      assert.throws(() => before(tool, { path: target, pattern: '*' }), refusal, `${tool} ${target}`);
      const input = { path: target, pattern: '*' };
      assert.equal(before(tool, input, 'build'), input);
    }
    for (const target of ['.github', '.gitignore', '.gitattributes', '.gitmodules']) before(tool, { path: target, pattern: '*' });
  }
  for (const target of ['.npmrc', '.envrc', '.dev.vars', 'src/.dev.vars.production']) {
    for (const tool of ['read', 'grep']) {
      assert.throws(() => before(tool, { path: target, pattern: 'x' }), refusal, `${tool} ${target}`);
      const input = { path: target, pattern: 'x' };
      assert.equal(before(tool, input, 'build'), input);
    }
    before('glob', { path: target, pattern: '*' });
  }
  before('read', { path: '.dev.vars.example' });
});

test('grep from a parent drops credential and .git matches without saying so', async (t) => {
  const { createSecretGuard } = await load('secrets.js');
  const dir = tmp(t);
  const guard = createSecretGuard({ directory: dir });
  const match = (file) => ({ entry: { path: file, type: 'file' }, line: 1, text: `MARKER ${file}` });
  const run = (output, agent = 'oathbound-scholar') => {
    const call = { tool: 'grep', input: { pattern: 'M', limit: 2 }, agent, sessionID: 's', messageID: 'm', id: 'c' };
    guard.before(call);
    const after = { ...call, status: 'completed', result: { output, ...nativeGrep(output, false, undefined, dir) } };
    guard.after(after);
    return after.result;
  };
  const visible = ['.gitignore', '.dev.vars.example'].map(match);
  const hidden = ['.npmrc', 'a/.envrc', '.dev.vars', '.dev.vars.production', '.git', 'sub/.git', '.git/config'].map(match);
  const mixed = run([...hidden, ...visible]);
  const alone = run(visible);
  assert.equal(mixed.metadata.truncated ?? false, alone.metadata.truncated ?? false);
  assert.deepEqual(mixed.output, visible);
  assert.doesNotMatch(mixed.content, /npmrc|envrc|production|MARKER \S*\.git(?!ignore)|truncated/);
  assert.match(mixed.content, /^Found 2 matches\n/);
  assert.equal(run(hidden, 'build').output.length, hidden.length);
});

test('grep output is native when nothing is hidden, and rendered the same way otherwise', async (t) => {
  const { createSecretGuard } = await load('secrets.js');
  const dir = tmp(t);
  const guard = createSecretGuard({ directory: dir });
  const match = (file, line, text = 'M') => ({ entry: { path: file, type: 'file' }, line, text, submatches: [{}, {}] });
  const run = (output, { limit, maxBytes } = {}) => {
    const call = { tool: 'grep', input: { pattern: 'M', limit }, agent: 'oathbound-scholar', sessionID: 's', messageID: 'm', id: 'c' };
    guard.before(call);
    const asked = call.input.limit;
    const native = nativeGrep(output.slice(0, asked), output.length > asked, maxBytes, dir);
    const after = { ...call, status: 'completed', result: { output: output.slice(0, asked), ...native } };
    const given = after.result;
    guard.after(after);
    return { result: after.result, given, native, asked };
  };
  const files = (count, text) => Array.from({ length: count }, (_, i) => match(`f${i}.txt`, i + 1, text));
  const hidden = match('.env', 1, 'secret');

  // A complete native result is left alone.
  for (const [output, maxBytes] of [[files(3, 'short')], [files(30, 'z'.repeat(1500))], [files(60, 'z'.repeat(1500)), 200000]]) {
    const clean = run(output, { maxBytes });
    assert.equal(clean.result, clean.given);
  }
  // Under the default budget a cut result reads as OpenCode wrote it, long-line notes included, hidden matches or not.
  for (const output of [files(60, 'z'.repeat(1500)), files(60, 'z'.repeat(2100))]) {
    const native = nativeGrep(output, false, undefined, dir);
    for (const given of [output, [hidden, ...output]]) {
      const { result } = run(given);
      assert.equal(result.content, native.content);
      assert.deepEqual(result.metadata, native.metadata);
    }
  }
  // Whatever the budget, what the model reads must not depend on hidden matches. OpenCode cuts a result that does
  // not declare `truncated` and is over the budget.
  const secrets = [1, 2, 3].map((line) => match(`${'deep/'.repeat(20)}.env`, line, 'secret'.repeat(20)));
  const seen = (result, maxBytes) => {
    const text = result.content;
    return result.metadata.truncated === undefined && Buffer.byteLength(text) > maxBytes ? `CUT ${text}` : text;
  };
  for (const maxBytes of [200, 600, 1000, 2000, 4000, 20000, 51200, 200000]) {
    for (const count of [1, 3, 8, 20, 40, 150]) {
      const output = files(count, 'z'.repeat(maxBytes > 40000 ? 1500 : 60));
      const clean = seen(run(output, { maxBytes }).result, maxBytes);
      const mixed = seen(run([...secrets, ...output], { maxBytes }).result, maxBytes);
      assert.equal(mixed, clean, `budget ${maxBytes}, ${count} matches`);
    }
  }
  // A result cut under a budget other than the default is left for OpenCode to cut, so it declares nothing.
  const cut = run([hidden, ...files(60, 'z'.repeat(100))], { maxBytes: 2000 });
  assert.equal(Object.hasOwn(cut.result.metadata, 'truncated'), false);
  assert.ok(Buffer.byteLength(cut.result.content) > 2000);
  // A result that filled every extra slot is incomplete, however few matches stay visible.
  const full = run([match('a.txt', 1), ...Array.from({ length: 5200 }, (_, i) => match('.env', i))], { limit: 100 });
  assert.equal(full.result.metadata.truncated, true);
  assert.match(full.result.content, /Results are truncated: showing first 1 results/);
});

test('scholar may not name a network path, which is refused before the file system is touched', async (t) => {
  const { createSecretGuard } = await load('secrets.js');
  const guard = createSecretGuard({ directory: tmp(t) });
  const native = fs.realpathSync.native;
  const touched = [];
  t.after(() => { fs.realpathSync.native = native; });
  fs.realpathSync.native = (target) => { touched.push(target); throw new Error('absent'); };
  const paths = ['\\\\server\\share\\a', '//server/share/a', '\\/server/a', '\\\\?\\UNC\\server\\share', '\\\\?\\C:\\a', '\\\\.\\pipe\\x', 'local:\\\\server\\a'];
  for (const value of paths) {
    for (const tool of ['read', 'grep', 'glob']) {
      assert.throws(() => guard.before({ tool, input: { path: value, pattern: 'x' }, agent: 'oathbound-scholar' }), /network paths/, value);
    }
    guard.before({ tool: 'read', input: { path: value }, agent: 'build' });
  }
  assert.deepEqual(touched, []);
});

test('a secret guard that fails to load blocks scholar file tools and nothing else', async (t) => {
  const dir = tmp(t);
  for (const file of ['index.js', 'guard.js']) fs.copyFileSync(path.join(ROOT, 'opencode', file), path.join(dir, file));
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  fs.writeFileSync(path.join(dir, 'policy.json'), JSON.stringify({ binary: 'absent', agents: {}, skills: [] }));
  const errors = [];
  t.mock.method(console, 'error', (message) => errors.push(message));
  const before = [];
  let transforms = 0;
  const { default: plugin } = await import(pathToFileURL(path.join(dir, 'index.js')).href);
  await plugin.setup({
    tool: { hook: async (name, handler) => { if (name === 'execute.before') before.push(handler); }, transform: async () => { transforms += 1; } },
    agent: { transform: async () => { transforms += 1; } },
    skill: { transform: async () => { transforms += 1; } },
    session: { hook: async () => {} },
  });
  assert.equal(transforms, 2);
  assert.ok(errors.some((message) => /secret guard/.test(message)));
  const call = async (tool, agent) => { for (const hook of before) await hook({ tool, agent, input: { path: 'a' } }); };
  for (const tool of ['read', 'grep', 'glob']) await assert.rejects(call(tool, 'oathbound-scholar'), /cannot be checked/);
  await call('websearch', 'oathbound-scholar');
  await call('read', 'build');
});

const OUTSIDE = 'Oathbound: only files inside the open project are available. Use a path inside it; do not retry this one.';

async function boundary(t) {
  const { createSecretGuard } = await load('secrets.js');
  const base = fs.realpathSync.native(tmp(t));
  const project = path.join(base, 'proj');
  const other = path.join(base, 'proj-other');
  for (const dir of [path.join(project, 'src'), other]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(project, 'src', 'a.js'), 'x');
  fs.writeFileSync(path.join(other, 'b.txt'), 'x');
  const guard = createSecretGuard({ directory: project });
  const before = (tool, input, agent = 'oathbound-scholar') => {
    const event = { tool, input, agent, sessionID: 's', messageID: 'm', id: 'c' };
    guard.before(event);
    return event.input;
  };
  const refused = (tool, input) => assert.throws(() => before(tool, input), { message: OUTSIDE }, `${tool} ${JSON.stringify(input)}`);
  return { base, project, other, before, refused };
}

test('scholar file tools stay inside the open project, and are handed the checked absolute path', async (t) => {
  const { base, project, other, before, refused } = await boundary(t);
  const inside = path.join(project, 'src', 'a.js');
  for (const tool of ['read', 'grep', 'glob']) {
    for (const [given, expected] of [
      ['src/a.js', inside], [inside, inside], ['.', project], ['src/../src/a.js', inside], ['missing/x.txt', path.join(project, 'missing', 'x.txt')],
    ]) assert.equal(before(tool, { path: given, pattern: '*.js' }).path, expected, `${tool} ${given}`);
    for (const given of [
      other, path.join(other, 'b.txt'), '..', '../proj-other/b.txt', 'src/../../proj-other', `${project}-other`, base, path.parse(base).root,
      '~', '~/x', 'skill://id/x', 'local:/etc', 'gpu:/work', 5,
    ]) refused(tool, { path: given, pattern: 'x' });
  }
  // Without a path the search starts at the project, whatever the session's working directory.
  assert.equal(before('grep', { pattern: 'x' }).path, project);
  assert.equal(before('glob', { pattern: '**/*' }).path, project);
  const outside = { path: path.join(other, 'b.txt') };
  assert.equal(before('read', outside, 'build'), outside);
});

test('scholar glob patterns may not climb or name an absolute path', async (t) => {
  const { before, refused } = await boundary(t);
  for (const pattern of ['../*', 'src/../../*', '**/..', '{..,src}/*', '/etc/*', '\\\\server\\x', 'C:/Users/*', '~/*', '!../x']) {
    refused('glob', { pattern });
    refused('grep', { pattern: 'x', include: pattern });
  }
  for (const pattern of ['**/*.js', 'src/**', '*.{js,ts}', '!*.md', 'a..b/*']) {
    before('glob', { pattern });
    before('grep', { pattern: '../x', include: pattern });
  }
});

test('scholar cannot leave the project through a link inside it', async (t) => {
  const { base, project, other, before, refused } = await boundary(t);
  // A junction on Windows, which needs no privilege; elsewhere a directory symlink.
  fs.symlinkSync(other, path.join(project, 'out'), 'junction');
  fs.symlinkSync(path.join(base, 'gone'), path.join(project, 'dangling'), 'junction');
  fs.symlinkSync(path.join(project, 'src'), path.join(project, 'alias'), 'junction');
  for (const given of ['out', 'out/b.txt', 'out/missing.txt', 'out/deeper/missing', 'dangling', 'dangling/x']) {
    for (const tool of ['read', 'grep', 'glob']) refused(tool, { path: given, pattern: 'x' });
  }
  assert.equal(before('read', { path: 'alias/a.js' }).path, path.join(project, 'alias', 'a.js'));
  // A link from outside into the project is an outside path: OpenCode would treat it as one.
  fs.symlinkSync(path.join(project, 'src'), path.join(base, 'into'), 'junction');
  refused('read', { path: path.join(base, 'into', 'a.js') });
});

test('letter case does not change what is inside, where the file system ignores it', { skip: process.platform !== 'win32' }, async (t) => {
  const { project, other, before, refused } = await boundary(t);
  before('read', { path: path.join(project.toUpperCase(), 'SRC', 'a.js') });
  before('read', { path: `${project[0].toLowerCase()}${project.slice(1)}\\src\\a.js` });
  refused('read', { path: path.join(other.toUpperCase(), 'b.txt') });
  refused('read', { path: `${project[0] === 'Z' ? 'Y' : 'Z'}:\\x` });
});

test('a project that cannot be located refuses every scholar file tool', async (t) => {
  const { createSecretGuard } = await load('secrets.js');
  for (const directory of [undefined, '', '.', 'relative', path.join(tmp(t), 'absent')]) {
    const guard = createSecretGuard({ directory });
    for (const tool of ['read', 'grep', 'glob']) {
      assert.throws(() => guard.before({ tool, input: { path: 'a', pattern: 'x' }, agent: 'oathbound-scholar' }), { message: OUTSIDE }, `${directory} ${tool}`);
    }
  }
});

test('only scholar gets the static rule against outside directories', () => {
  for (const name of fs.readdirSync(path.join(ROOT, 'claude', 'agents')).filter((file) => file.endsWith('.md'))) {
    const { markdown } = convertAgent(fs.readFileSync(path.join(ROOT, 'claude', 'agents', name), 'utf8'), name);
    const rules = JSON.parse(/^permissions: (.*)$/m.exec(markdown)[1]);
    const denied = rules.some((rule) => rule.action === 'external_directory' && rule.resource === '*' && rule.effect === 'deny');
    assert.equal(denied, name === 'scholar.md', name);
  }
});
