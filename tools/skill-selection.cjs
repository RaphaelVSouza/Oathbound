'use strict';

const fs = require('node:fs');
const path = require('node:path');

const RUNNER_OVERRIDE = /^SKILL\.(claude|agy|codex|opencode)\.md$/;
// Host guidance read only by the other runners' SKILL overrides. OpenCode has its own override and no such file.
const OTHER_RUNNER_GUIDANCE = /^references\/(claude|agy|codex)\.md$/;
const DEFAULT_SOURCE_ROOT = path.resolve(__dirname, '..');

function* selectSkillFiles(skillDir, runner, files) {
  const overrideName = `SKILL.${runner}.md`;
  const hasOverride = fs.existsSync(path.join(skillDir, overrideName));
  for (const full of files) {
    const rel = path.relative(skillDir, full).split(path.sep).join('/');
    if (rel === overrideName) {
      yield { rel: 'SKILL.md', full };
      continue;
    }
    if (RUNNER_OVERRIDE.test(rel)) continue;
    if (runner !== 'codex' && rel === 'agents/openai.yaml') continue;
    if (runner === 'opencode' && OTHER_RUNNER_GUIDANCE.test(rel)) continue;
    if (hasOverride && rel === 'SKILL.md') continue;
    yield { rel, full };
  }
}

function parseSkillList(value) {
  if (!value) return [];
  const raw = Array.isArray(value) ? value : [value];
  return raw
    .flatMap(item => String(item).split(','))
    .map(item => item.trim())
    .filter(Boolean);
}

function readJsonFile(filePath, fallback) {
  if (!filePath || !fs.existsSync(filePath)) return fallback;
  const raw = fs.readFileSync(filePath, 'utf8').trim();
  if (raw === '') return fallback;
  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new Error(`Invalid JSON in ${filePath}: ${err.message}`);
  }
}

function loadSkillConflicts(sourceRoot = DEFAULT_SOURCE_ROOT) {
  const conflictsPath = path.join(sourceRoot, 'tools', 'skill-conflicts.json');
  const data = readJsonFile(conflictsPath, null);
  return data && typeof data === 'object' ? data : { schema: 1, runners: {} };
}

function readInstallConfig(homeDir) {
  if (!homeDir) return {};
  const configPath = path.join(homeDir, '.oathbound', 'install-config.json');
  const data = readJsonFile(configPath, {});
  return data && typeof data === 'object' ? data : {};
}

function readClaudeHostState(homeDir, projectRoot) {
  const settingsFiles = [];
  if (homeDir) settingsFiles.push(path.join(homeDir, '.claude', 'settings.json'));
  if (projectRoot && path.resolve(projectRoot) !== path.resolve(homeDir || '')) {
    settingsFiles.push(path.join(projectRoot, '.claude', 'settings.json'));
  }

  let disableBundledSkills = false;
  const enabledPlugins = {};

  for (const file of settingsFiles) {
    if (!fs.existsSync(file)) continue;
    let parsed = null;
    try {
      const raw = fs.readFileSync(file, 'utf8').trim();
      if (raw.startsWith('{')) parsed = JSON.parse(raw);
    } catch (_) {
      parsed = null;
    }
    if (!parsed || typeof parsed !== 'object') continue;
    if (typeof parsed.disableBundledSkills === 'boolean') {
      disableBundledSkills = parsed.disableBundledSkills;
    }
    if (parsed.enabledPlugins && typeof parsed.enabledPlugins === 'object') {
      Object.assign(enabledPlugins, parsed.enabledPlugins);
    }
  }

  return { bundledActive: !disableBundledSkills, enabledPlugins };
}

function isConflictActive(entry, runner, hostState) {
  if (!entry || typeof entry !== 'object') return false;
  if (entry.kind === 'bundled') {
    return runner === 'claude' ? hostState.bundledActive : true;
  }
  if (entry.kind === 'plugin') {
    return Boolean(entry.hostSkill && hostState.enabledPlugins?.[entry.hostSkill] === true);
  }
  if (entry.kind === 'always') return true;
  return false;
}

/**
 * Resolves Oathbound skills to skip for a runner and host context.
 */
function resolveExcludedSkills(options = {}) {
  const runner = options.runner;
  const sourceRoot = options.sourceRoot || DEFAULT_SOURCE_ROOT;
  const homeDir = options.homeDir || null;
  const projectRoot = options.projectRoot || null;

  const installConfig = readInstallConfig(homeDir);
  const runnerConfig = (installConfig.runners && runner && installConfig.runners[runner]) || {};

  const disableBuiltins = options.disableBuiltins !== undefined
    ? Boolean(options.disableBuiltins)
    : Boolean(runnerConfig.disableBuiltins ?? installConfig.disableBuiltins ?? false);

  const keepRedundantSkills = options.keepRedundantSkills !== undefined
    ? Boolean(options.keepRedundantSkills)
    : Boolean(runnerConfig.keepRedundantSkills ?? installConfig.keepRedundantSkills ?? false);

  const excluded = new Set();
  const reasons = new Map();

  if (!keepRedundantSkills && !disableBuiltins && runner) {
    const conflicts = loadSkillConflicts(sourceRoot);
    const runnerEntry = conflicts.runners?.[runner];
    const redundant = runnerEntry?.redundantSkills || {};
    const hostState = runner === 'claude'
      ? readClaudeHostState(homeDir, projectRoot)
      : { bundledActive: true, enabledPlugins: {} };

    for (const [skillName, info] of Object.entries(redundant)) {
      if (isConflictActive(info, runner, hostState)) {
        excluded.add(skillName);
        reasons.set(skillName, info.reason || `redundant with ${runner} ${info.hostSkill}`);
      }
    }
  }

  for (const skill of parseSkillList(installConfig.excludeSkills)) {
    excluded.add(skill);
    reasons.set(skill, 'excluded by install-config.json');
  }
  for (const skill of parseSkillList(runnerConfig.excludeSkills)) {
    excluded.add(skill);
    reasons.set(skill, `excluded by install-config.json (${runner})`);
  }
  for (const skill of parseSkillList(options.excludeSkills)) {
    excluded.add(skill);
    reasons.set(skill, 'excluded by --exclude-skills');
  }

  const forcedIncludes = new Set([
    ...parseSkillList(installConfig.includeSkills),
    ...parseSkillList(runnerConfig.includeSkills),
    ...parseSkillList(options.includeSkills),
  ]);
  for (const skill of forcedIncludes) {
    excluded.delete(skill);
    reasons.delete(skill);
  }

  return { excluded, reasons, keepRedundantSkills, disableBuiltins };
}

module.exports = {
  selectSkillFiles,
  parseSkillList,
  loadSkillConflicts,
  readInstallConfig,
  resolveExcludedSkills,
};
