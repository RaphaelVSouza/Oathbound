'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { stageOpencodePackage } = require('./build-plugin.cjs');

const sha256 = (content) => crypto.createHash('sha256').update(content).digest('hex');

// Agents of earlier Oathbound versions, whose own permission rules override the current workflow.
const RETIRED_AGENTS = ['oathkeeper', 'notary', 'herald'];

function listFiles(dir, prefix = '') {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const rel = prefix + entry.name;
    return entry.isDirectory() ? listFiles(path.join(dir, entry.name), `${rel}/`) : [rel];
  }).sort();
}

// The environment is consulted only for a real global install; an explicit home or root overrides it.
function resolveTargets(options) {
  const env = options.env || process.env;
  if (!options.global) {
    const root = path.resolve(options.root || options.project || process.cwd());
    return { root, pluginDir: path.join(root, '.opencode', 'plugins', 'oathbound') };
  }
  const explicit = options.root || options.homeDir;
  const root = path.resolve(explicit || os.homedir());
  const configDir = (!explicit && (env.OPENCODE_CONFIG_DIR || (env.XDG_CONFIG_HOME && path.join(env.XDG_CONFIG_HOME, 'opencode'))))
    || path.join(root, '.config', 'opencode');
  return { root, pluginDir: path.resolve(configDir, 'plugins', 'oathbound') };
}

function readManifest(manifestPath, pluginDir) {
  if (!fs.existsSync(manifestPath)) return null;
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (error) {
    throw new Error(`Invalid JSON in ${manifestPath}: ${error.message}`);
  }
  return manifest.pluginDir === pluginDir && Array.isArray(manifest.files) ? manifest : null;
}

// Manifest entries are untrusted input: only paths that stay inside the plugin directory are touched.
function insidePlugin(pluginDir, rel) {
  const full = path.resolve(pluginDir, rel);
  if (!full.startsWith(pluginDir + path.sep)) throw new Error(`Manifest path escapes the plugin directory: ${rel}`);
  return full;
}

function removeEmptyDirs(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) removeEmptyDirs(path.join(dir, entry.name));
  }
  if (fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
}

// Only checks that the files exist; user agents are never read, moved or removed.
function findRetiredAgents(pluginDir) {
  const agentsDir = path.join(path.dirname(path.dirname(pluginDir)), 'agents');
  return RETIRED_AGENTS.map((id) => path.join(agentsDir, `${id}.md`)).filter((file) => fs.existsSync(file));
}

/**
 * Installs, upgrades or uninstalls the OpenCode plugin directory. OpenCode configuration, user agents
 * and user skills are never read or written; retired Oathbound agent files are only reported.
 *
 * @param {object} options `global`, `project`, `homeDir`, `root`, `upgrade`, `uninstall`, `dryRun`,
 *   `sourceRoot`, `excludeSkills`, `includeSkills`, `keepRedundantSkills`.
 * @returns {{targetRoot: string, pluginDir: string, manifestPath: string, dryRun: boolean,
 *   uninstall: boolean, written: string[], removed: string[], preserved: string[], outdated: string[], retired: string[]}}
 *   Paths in the lists are relative to `pluginDir`, except `retired`, which holds full paths.
 * @throws {Error} When the plugin directory is a link or holds files Oathbound did not install,
 *   when there is nothing to uninstall, or when the package cannot be built.
 */
function installOpencode(options) {
  const { root, pluginDir } = resolveTargets(options);
  const manifestPath = path.join(root, '.oathbound', 'opencode-manifest.json');
  const dryRun = Boolean(options.dryRun);
  const result = { targetRoot: root, pluginDir, manifestPath, dryRun, uninstall: Boolean(options.uninstall), written: [], removed: [], preserved: [], outdated: [], retired: [] };

  if (fs.lstatSync(pluginDir, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error(`Refusing to modify a linked plugin directory: ${pluginDir}`);
  }
  const manifest = readManifest(manifestPath, pluginDir);
  if (!options.uninstall) result.retired = findRetiredAgents(pluginDir);
  const recorded = new Map((manifest?.files || []).map((file) => [file.path, file.sha256]));
  const hashAt = (rel) => {
    const full = insidePlugin(pluginDir, rel);
    return fs.existsSync(full) ? sha256(fs.readFileSync(full)) : null;
  };
  const remove = (rel) => {
    const current = hashAt(rel);
    if (current === null) return;
    if (current !== recorded.get(rel)) return result.preserved.push(rel);
    if (!dryRun) fs.unlinkSync(insidePlugin(pluginDir, rel));
    result.removed.push(rel);
  };

  if (options.uninstall) {
    if (!manifest) throw new Error(`No Oathbound OpenCode installation recorded for ${pluginDir}.`);
    for (const rel of recorded.keys()) remove(rel);
    if (!dryRun) {
      removeEmptyDirs(pluginDir);
      fs.unlinkSync(manifestPath);
    }
    return result;
  }

  if (!manifest && fs.existsSync(pluginDir) && (!fs.statSync(pluginDir).isDirectory() || fs.readdirSync(pluginDir).length > 0)) {
    throw new Error(`${pluginDir} already exists and was not installed by Oathbound. Move it elsewhere and run the installer again.`);
  }

  const sourceRoot = path.resolve(options.sourceRoot || path.join(__dirname, '..'));
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'oathbound-opencode-'));
  const files = [];
  let version;
  try {
    stageOpencodePackage(staging, sourceRoot, {
      homeDir: path.resolve(options.homeDir || (options.global ? root : os.homedir())),
      excludeSkills: options.excludeSkills,
      includeSkills: options.includeSkills,
      keepRedundantSkills: options.keepRedundantSkills,
    });
    version = JSON.parse(fs.readFileSync(path.join(staging, 'package.json'), 'utf8')).version;
    const installed = [];
    for (const rel of listFiles(staging)) {
      const content = fs.readFileSync(path.join(staging, rel));
      const next = sha256(content);
      const current = hashAt(rel);
      if (current !== null && current !== next) {
        if (current !== recorded.get(rel)) {
          result.preserved.push(rel);
          continue;
        }
        if (!options.upgrade) {
          result.outdated.push(rel);
          installed.push({ path: rel, sha256: current });
          continue;
        }
      }
      if (current !== next) result.written.push(rel);
      installed.push({ path: rel, sha256: next });
      if (current === next || dryRun) continue;
      const full = insidePlugin(pluginDir, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content);
      if (rel.startsWith('native/')) fs.chmodSync(full, 0o755);
    }
    files.push(...installed);
    const planned = new Set(listFiles(staging));
    for (const [rel, hash] of recorded) {
      if (planned.has(rel)) continue;
      if (options.upgrade) remove(rel);
      else if (hashAt(rel) !== null) files.push({ path: rel, sha256: hash });
    }
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }

  if (!dryRun) {
    fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
    fs.writeFileSync(manifestPath, JSON.stringify({ schema: 2, version, pluginDir, files }, null, 2) + '\n');
  }
  return result;
}

/** Renders the CLI report for an `installOpencode` result. */
function formatReport(result) {
  const verb = (done, pending) => (result.dryRun ? `Would ${pending}` : done);
  const lines = [`OpenCode plugin directory: ${result.pluginDir}`];
  for (const rel of result.written) lines.push(`  ${verb('Wrote', 'write')} ${rel}`);
  for (const rel of result.removed) lines.push(`  ${verb('Removed', 'remove')} ${rel}`);
  for (const rel of result.preserved) lines.push(`  Kept locally modified or unknown file: ${rel}`);
  for (const rel of result.outdated) lines.push(`  Outdated, pass --upgrade to replace: ${rel}`);
  if (result.uninstall && result.preserved.length > 0) lines.push('OpenCode still discovers the remaining files. Review and move them yourself.');
  if (!result.uninstall) {
    lines.push('Agents are registered as oathbound-<role>. Your OpenCode configuration was not changed.');
    lines.push('If your permissions deny skills by default, add one allow rule per skill you want:');
    lines.push('  { "action": "skill", "resource": "<skill-id>", "effect": "allow" }');
  }
  for (const file of result.retired) {
    lines.push(`Warning: ${file} may belong to an earlier Oathbound version. Review it and move it out of the agents folder.`);
  }
  if (result.dryRun) lines.push('Dry run: nothing was changed.');
  return lines.join('\n');
}

module.exports = { installOpencode, formatReport };
