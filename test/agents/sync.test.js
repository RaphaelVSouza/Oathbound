'use strict';
// Test the synchronization checker, without quota. Run: node test/agents/sync.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-'));
const mk = (n) => { const d = path.join(tmp, n); fs.mkdirSync(d); return d; };
process.env.CLAUDE_AGENTS_DIR = mk('claude');
process.env.CODEX_AGENTS_DIR = mk('codex');
process.env.GEMINI_AGENTS_DIR = mk('gemini');
const { run, check, insert, norm, resolveRule } = require('./sync.js');

const RULE = 'Secrets: never read `.env`.';
const cfgPath = path.join(tmp, 'rules.json');
fs.writeFileSync(cfgPath, JSON.stringify({ forbidden: ['GIT_CONFIG_GLOBAL'], rules: { smith: [RULE] } }));

// check: missing and prohibited
assert.deepStrictEqual(check('nothing', 'smith', { rules: { smith: [RULE] } }).map((p) => p.type), ['missing']);
assert.deepStrictEqual(check(`- ${RULE}\n$env:GIT_CONFIG_GLOBAL`, 'smith', { rules: { smith: [RULE] }, forbidden: ['GIT_CONFIG_GLOBAL'] }).map((p) => p.type), ['forbidden']);
// Line breaks and escaped \n do not count as differences.
assert.strictEqual(norm('a\\nb   c\nd'), 'a b c d');
assert.deepStrictEqual(check('Secrets: never\nread `.env`.', 'smith', { rules: { smith: [RULE] } }), []);

// insert: Markdown with Receipt, Markdown without Receipt, multiline TOML, single-line TOML
assert.match(insert('body\n\nReceipt:\n```x```\n', '.md', RULE), /- Secrets[^\n]*\n\nReceipt:/);
assert.match(insert('body\n', '.md', RULE), /body\n\n- Secrets/);
const tomlMulti = 'name = "smith"\ndeveloper_instructions = """\nbody\n"""\n';
assert.match(insert(tomlMulti, '.toml', RULE), /body\n\n- Secrets[^\n]*\n"""/);
const tomlLine = 'name = "a"\ndeveloper_instructions = "body"\n';
assert.match(insert(tomlLine, '.toml', RULE), /body\\n\\n- Secrets[^\n]*"\n$/);

// run: missing, divergence, apply, and idempotence
const pClaude = path.join(process.env.CLAUDE_AGENTS_DIR, 'smith.md');
const pCodex = path.join(process.env.CODEX_AGENTS_DIR, 'smith.toml');
fs.writeFileSync(pClaude, `- ${RULE}\n`);
let report = run({ cfgPath });
assert.deepStrictEqual(report.map((r) => `${r.cli}:${r.type}`), ['codex:absent', 'gemini:absent']);

fs.writeFileSync(pCodex, tomlMulti);
fs.writeFileSync(path.join(process.env.GEMINI_AGENTS_DIR, 'smith.md'), 'body $env:GIT_CONFIG_GLOBAL\n');
report = run({ cfgPath });
assert.deepStrictEqual(report.map((r) => `${r.cli}:${r.type}`).sort(), ['codex:missing', 'gemini:forbidden', 'gemini:missing']);

report = run({ cfgPath, apply: true });
assert.deepStrictEqual(report.map((r) => `${r.cli}:${r.type}`), ['gemini:forbidden'], 'apply does not remove prohibited content');
const before = fs.readFileSync(pCodex, 'utf8');
run({ cfgPath, apply: true });
assert.strictEqual(fs.readFileSync(pCodex, 'utf8'), before, 'apply is idempotent');

// The documentation agent has different names in Claude and the other CLIs.
fs.writeFileSync(cfgPath, JSON.stringify({
  names: { codex: { scribe: 'docs' }, gemini: { scribe: 'docs' } },
  rules: { scribe: [RULE] },
}));
fs.writeFileSync(path.join(process.env.CLAUDE_AGENTS_DIR, 'scribe.md'), `- ${RULE}\n`);
fs.writeFileSync(path.join(process.env.CODEX_AGENTS_DIR, 'docs.toml'), tomlMulti);
fs.writeFileSync(path.join(process.env.GEMINI_AGENTS_DIR, 'docs.md'), `- ${RULE}\n`);
assert.deepStrictEqual(run({ cfgPath }).map(({ cli, agent, type }) => ({ cli, agent, type })), [
  { cli: 'codex', agent: 'scribe', type: 'missing' },
]);
assert.deepStrictEqual(run({ cfgPath, apply: true }), []);

// CLI-specific rule
const cliRule = { claude: 'Gate: uses hook.', default: 'Gate: requests OK.' };
assert.strictEqual(resolveRule(cliRule, 'claude'), 'Gate: uses hook.');
assert.strictEqual(resolveRule(cliRule, 'gemini'), 'Gate: requests OK.');
assert.strictEqual(resolveRule(RULE, 'claude'), RULE);
assert.deepStrictEqual(check('- Gate: uses hook.\n', 'smith', { rules: { smith: [cliRule] } }, 'claude'), []);
assert.deepStrictEqual(check('- Gate: uses hook.\n', 'smith', { rules: { smith: [cliRule] } }, 'codex').map((p) => p.type), ['missing']);
assert.deepStrictEqual(check('- Gate: requests OK.\n', 'smith', { rules: { smith: [cliRule] } }, 'codex'), []);

fs.writeFileSync(cfgPath, JSON.stringify({ rules: { smith: [cliRule] } }));
fs.writeFileSync(path.join(process.env.CLAUDE_AGENTS_DIR, 'smith.md'), '- Gate: uses hook.\n');
fs.writeFileSync(path.join(process.env.CODEX_AGENTS_DIR, 'smith.toml'), tomlMulti);
fs.writeFileSync(path.join(process.env.GEMINI_AGENTS_DIR, 'smith.md'), '- Gate: requests OK.\n');
assert.deepStrictEqual(run({ cfgPath }).map(({ cli, agent, type }) => ({ cli, agent, type })), [
  { cli: 'codex', agent: 'smith', type: 'missing' },
]);
assert.deepStrictEqual(run({ cfgPath, apply: true }), []);
assert.match(fs.readFileSync(path.join(process.env.CODEX_AGENTS_DIR, 'smith.toml'), 'utf8'), /- Gate: requests OK\./);

fs.rmSync(tmp, { recursive: true, force: true });
console.log('ok synchronization.test');
