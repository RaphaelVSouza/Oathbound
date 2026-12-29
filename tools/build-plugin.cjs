'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { selectSkillFiles, parseSkillList, resolveExcludedSkills } = require('./skill-selection.cjs');

const source = path.resolve(__dirname, '..');

function* walkSkillFiles(dir) {
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, item.name);
    if (item.isDirectory()) {
      yield* walkSkillFiles(full);
    } else {
      yield full;
    }
  }
}

function copySkillsFromDir(skillsSrc, runner, destDir, excluded = new Set()) {
  if (!fs.existsSync(skillsSrc)) return;
  for (const entry of fs.readdirSync(skillsSrc, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (excluded.has(entry.name)) continue;
    const skillSrc = path.join(skillsSrc, entry.name);
    const skillDest = path.join(destDir, entry.name);
    for (const { full, rel } of selectSkillFiles(skillSrc, runner, walkSkillFiles(skillSrc))) {
      const target = path.join(skillDest, ...rel.split('/'));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(full, target, fs.constants.COPYFILE_EXCL);
    }
  }
}

const RUNNER_EXCLUSIVE_SKILL_DIRS = {
  agy: ['agy', 'config', 'skills'],
  claude: ['claude', 'skills'],
  codex: ['codex', 'skills'],
  hermes: ['hermes', 'skills'],
};

function copySkillsForRunner(runner, destDir, sourceRoot = source, options = {}) {
  const { excluded } = resolveExcludedSkills({
    runner,
    sourceRoot,
    homeDir: options.homeDir,
    projectRoot: options.projectRoot,
    excludeSkills: options.excludeSkills,
    includeSkills: options.includeSkills,
    keepRedundantSkills: options.keepRedundantSkills,
    disableBuiltins: options.disableBuiltins,
  });
  copySkillsFromDir(path.join(sourceRoot, 'skills'), runner, destDir, excluded);
  const exclusiveParts = RUNNER_EXCLUSIVE_SKILL_DIRS[runner];
  if (exclusiveParts) {
    copySkillsFromDir(path.join(sourceRoot, ...exclusiveParts), runner, destDir, excluded);
  }
}

// Same lookup order as findNativeHookBinary in tools/install.ts.
function findNativeHookBinary(sourceRoot = source) {
  if (process.env.OATHBOUND_NATIVE_BIN && fs.existsSync(process.env.OATHBOUND_NATIVE_BIN)) {
    return process.env.OATHBOUND_NATIVE_BIN;
  }
  const ext = process.platform === 'win32' ? '.exe' : '';
  const candidates = [
    path.join(sourceRoot, 'native', 'bin', `oathbound-hook-${process.platform}-${process.arch}${ext}`),
    path.join(sourceRoot, 'native', 'oathbound-hook', 'target', 'release', `oathbound-hook${ext}`),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error(
    'Native hook binary not found. Set OATHBOUND_NATIVE_BIN, add native/bin/oathbound-hook-<platform>-<arch>, ' +
    'or run `cargo build --release` in native/oathbound-hook. Checked: ' + candidates.join(', ')
  );
}

function createPackageContext(out, sourceRoot = source) {
  const version = fs.readFileSync(path.join(sourceRoot, 'VERSION'), 'utf8').trim();
  const readJson = (relPath) => JSON.parse(fs.readFileSync(path.join(sourceRoot, relPath), 'utf8'));
  return {
    out,
    sourceRoot,
    version,
    copy: (from, to) => fs.cpSync(path.join(sourceRoot, from), path.join(out, to), { recursive: true, errorOnExist: true, force: false }),
    write: (file, value) => {
      const full = path.join(out, file);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
    },
    readJson,
    loadManifest: (relPath) => {
      const manifest = readJson(relPath);
      manifest.version = version;
      delete manifest.agents;
      delete manifest.skills;
      return manifest;
    },
  };
}

function writeClaudePackage(ctx, nativeBin, options) {
  const { out, copy, write, readJson, loadManifest } = ctx;
  copySkillsForRunner('claude', path.join(out, 'skills'), source, options);
  write('.claude-plugin/plugin.json', loadManifest('.claude-plugin/plugin.json'));
  write('.claude-plugin/marketplace.json', readJson('.claude-plugin/marketplace.json'));
  copy('claude/agents', 'agents');
  copy('assets/logo.svg', 'assets/logo.svg');
  copy('workflows', 'workflows');
  copy('claude/hooks', 'claude/hooks');
  copy('hooks', 'hooks');
  copyNativeBinary(out, nativeBin);
}

function copyNativeBinary(out, nativeBin) {
  // Name from the source binary, not the build host, so cross-built targets keep the right suffix.
  const name = path.extname(nativeBin).toLowerCase() === '.exe' ? 'oathbound-hook.exe' : 'oathbound-hook';
  const nativeDest = path.join(out, 'native', 'bin', name);
  fs.mkdirSync(path.dirname(nativeDest), { recursive: true });
  fs.copyFileSync(nativeBin, nativeDest);
  fs.chmodSync(nativeDest, 0o755);
  return name;
}

function writeAgyPackage(ctx, _input, options) {
  const { out, copy, write, loadManifest } = ctx;
  copySkillsForRunner('agy', path.join(out, 'skills'), source, options);
  write('.antigravity-plugin/plugin.json', loadManifest('.antigravity-plugin/plugin.json'));
  copy('agy/config/agents', 'agents');
  copy('assets', 'assets');
}

function writeCodexPackage(ctx, _input, options) {
  const { out, copy, write, readJson, loadManifest } = ctx;
  write('plugins/oathbound/plugin.json', loadManifest('codex/plugin.json'));
  copy('codex/mcp-env.json', 'plugins/oathbound/.codex-plugin/plugin.json');
  copy('assets/logo.svg', 'plugins/oathbound/assets/logo.svg');
  copySkillsForRunner('codex', path.join(out, 'plugins/oathbound/skills'), source, options);
  copy('codex/agents', 'setup/agents');
  copy('codex/hooks.json', 'setup/hooks.json');
  write('.agents/plugins/marketplace.json', readJson('codex/marketplace.json'));
}

function writeHermesPackage(ctx, _input, options) {
  const { out, version, copy } = ctx;
  copy('hermes/__init__.py', '__init__.py');
  copy('hermes/advisor_nudge.py', 'advisor_nudge.py');
  const manifest = [
    'name: oathbound',
    `version: ${JSON.stringify(version)}`,
    'description: Portable Oathbound skills and an Advisor reminder hook for Hermes Agent.',
    'provides_hooks: [transform_tool_result]',
    'config_schema:',
    '  advisor_nudge:',
    '    type: bool',
    '    default: true',
    'author: Raphael Vieira',
    'license: MIT',
    '',
  ].join('\n');
  fs.writeFileSync(path.join(out, 'plugin.yaml'), manifest, { flag: 'wx' });
  copySkillsForRunner('hermes', path.join(out, 'skills'), source, options);
}

function writeOpencodePackage(ctx, nativeBin, options) {
  const { out, sourceRoot, version, copy, write } = ctx;
  const { convertAgent, describeSkills } = require('./opencode-package.cjs');
  copySkillsForRunner('opencode', path.join(out, 'skills'), sourceRoot, options);
  write('package.json', { name: 'oathbound', version, type: 'module', private: true, exports: { '.': './index.js' } });
  copy('opencode/index.js', 'index.js');
  for (const file of ['guard.js', 'secrets.js', 'page.js', 'html.js', 'view.js', 'agent-log.js', 'monitor.js']) copy(`opencode/${file}`, file);
  copy('opencode/context.js', 'context.js');
  const agents = {};
  const agentsSrc = path.join(sourceRoot, 'claude', 'agents');
  fs.mkdirSync(path.join(out, 'agents'));
  for (const file of fs.readdirSync(agentsSrc).filter((name) => name.endsWith('.md')).sort()) {
    const agent = convertAgent(fs.readFileSync(path.join(agentsSrc, file), 'utf8'), file, path.join(sourceRoot, 'skills'));
    fs.writeFileSync(path.join(out, 'agents', `${agent.id}.md`), agent.markdown, { flag: 'wx' });
    agents[agent.id] = agent.policy;
  }
  const binary = copyNativeBinary(out, nativeBin);
  write('policy.json', { binary, agents, skills: describeSkills(path.join(out, 'skills')) });
}

// Writes the package into an existing empty directory, which may be outside the repository (installer staging).
function stageOpencodePackage(out, sourceRoot = source, options = {}) {
  writeOpencodePackage(createPackageContext(out, sourceRoot), findNativeHookBinary(sourceRoot), options);
}

// Each host pairs its writer with an optional preflight. The preflight runs before the
// destination exists; its result is the writer's second argument.
const HOST_PACKAGES = new Map([
  ['claude', { preflight: () => findNativeHookBinary(), write: writeClaudePackage }],
  ['agy', { write: writeAgyPackage }],
  ['codex', { write: writeCodexPackage }],
  ['hermes', { write: writeHermesPackage }],
  ['opencode', { preflight: () => findNativeHookBinary(), write: writeOpencodePackage }],
]);

function buildPlugin(runner, destination, options = {}) {
  if (!HOST_PACKAGES.has(runner) || !destination) {
    throw new Error('Usage: node tools/build-plugin.cjs <claude|agy|codex|hermes|opencode> <new-directory> [--exclude-skills <list>] [--include-skills <list>] [--keep-redundant-skills] [--home <dir>]');
  }
  const out = path.resolve(destination);
  const parent = fs.realpathSync(path.dirname(out));
  const relative = path.relative(fs.realpathSync(source), parent);
  if (relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative)) {
    throw new Error('The destination must be a new directory inside the repository.');
  }
  const host = HOST_PACKAGES.get(runner);
  const input = host.preflight ? host.preflight() : undefined;
  fs.mkdirSync(out, { recursive: false });
  host.write(createPackageContext(out), input, options);
  return out;
}

function parseBuildCliArgs(argv) {
  const [runner, destination, ...rest] = argv;
  const options = {};
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg === '--exclude-skills' || arg.startsWith('--exclude-skills=')) {
      const value = arg.includes('=') ? arg.split('=').slice(1).join('=') : rest[++i];
      if (!value) throw new Error('Missing value for --exclude-skills');
      options.excludeSkills = [...(options.excludeSkills || []), ...parseSkillList(value)];
    } else if (arg === '--include-skills' || arg.startsWith('--include-skills=')) {
      const value = arg.includes('=') ? arg.split('=').slice(1).join('=') : rest[++i];
      if (!value) throw new Error('Missing value for --include-skills');
      options.includeSkills = [...(options.includeSkills || []), ...parseSkillList(value)];
    } else if (arg === '--keep-redundant-skills' || arg === '--no-skip-redundant') {
      options.keepRedundantSkills = true;
    } else if (arg === '--disable-builtins') {
      options.disableBuiltins = true;
    } else if (arg === '--home' || arg.startsWith('--home=')) {
      const value = arg.includes('=') ? arg.split('=').slice(1).join('=') : rest[++i];
      if (!value) throw new Error('Missing value for --home');
      options.homeDir = path.resolve(value);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return { runner, destination, options };
}

if (require.main === module) {
  try {
    const { runner, destination, options } = parseBuildCliArgs(process.argv.slice(2));
    console.log(buildPlugin(runner, destination, options));
  }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { buildPlugin, stageOpencodePackage, findNativeHookBinary, copySkillsForRunner, RUNNER_EXCLUSIVE_SKILL_DIRS };
