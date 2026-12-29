const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
function fixtureDir(label: string): string {
  const dir = path.join(__dirname, '..', '.scratch', label + randomUUID());
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
const { install, parseArgs, sha256, LEGACY_IDS } = require('../tools/install.ts');
const { buildPlugin } = require('../tools/build-plugin.cjs');
const claudeWorkflow = '.claude/workflows/revisao-arquitetura.js';

function walkAllFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkAllFiles(full));
    } else {
      files.push(full);
    }
  }
  return files;
}

for (const [runner, skillPath] of [
  ['claude', '.claude/skills'],
  ['agy', '.gemini/config/skills']
] as const) {
  test(`${runner} plugin and clean direct install contain identical skill files`, t => {
    const root = fixtureDir(`${runner}-skill-parity-`);
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));

    const packageRoot = buildPlugin(runner, path.join(root, 'package'));
    const installedRoot = path.join(root, 'installed');
    fs.mkdirSync(installedRoot);
    install({ root: installedRoot, runner, global: true });

    const packagedSkills = path.join(packageRoot, 'skills');
    const installedSkills = path.join(installedRoot, skillPath);
    const relativeFiles = (dir: string) => walkAllFiles(dir).map(file => path.relative(dir, file)).sort();
    const packagedFiles = relativeFiles(packagedSkills);
    assert.ok(packagedFiles.length > 0);
    assert.deepEqual(relativeFiles(installedSkills), packagedFiles);
    for (const file of packagedFiles) {
      assert.deepEqual(
        fs.readFileSync(path.join(installedSkills, file)),
        fs.readFileSync(path.join(packagedSkills, file)),
        file
      );
    }
  });
}

test('parseArgs validates allowed runners and rejects invalid or conflicting options', () => {
  assert.equal(parseArgs(['--runner', 'all']).runner, 'all');
  assert.equal(parseArgs(['--runner', 'claude']).runner, 'claude');
  assert.equal(parseArgs(['--runner', 'agy']).runner, 'agy');

  assert.throws(() => parseArgs(['--runner', 'cursor']), /Unsupported runner: cursor/);
  assert.equal(parseArgs(['--runner', 'opencode']).runner, 'opencode');
  assert.equal(parseArgs(['--runner', 'codex']).runner, 'codex');
  assert.throws(() => parseArgs(['--runner', 'generic']), /Unsupported runner: generic/);

  assert.throws(() => parseArgs(['--global', '--project', '.']), /--global and --project cannot be combined/);
  assert.throws(() => parseArgs(['--global', '--audit-docs']), /--audit-docs is only available for project installations/);

  const parsedNoDedupe = parseArgs(['--no-dedupe-skills']);
  assert.equal(parsedNoDedupe.dedupeSkills, false);

  const parsedCustom = parseArgs([
    '--global',
    '--exclude-skills', 'create-adr,migration',
    '--include-skills=refactor-safely',
    '--keep-redundant-skills',
    '--disable-builtins'
  ]);
  assert.deepEqual(parsedCustom.excludeSkills, ['create-adr', 'migration']);
  assert.deepEqual(parsedCustom.includeSkills, ['refactor-safely']);
  assert.equal(parsedCustom.keepRedundantSkills, true);
  assert.equal(parsedCustom.disableBuiltins, true);

  assert.throws(() => parseArgs(['--project', '.', '--disable-builtins']), /--disable-builtins is only available for global installations/);
});

test('Codex installs eight agents and preserves local edits during upgrade', t => {
  const root = fixtureDir('codex-install-');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const options = { root, runner: 'codex' as const };
  const first = install(options);
  assert.equal(first.manifest.files.length, 8);
  assert.ok(first.manifest.files.some(file => file.path === '.codex/agents/witness.toml'));
  assert.deepEqual(install(options).manifest.files, first.manifest.files);
  const scout = path.join(root, '.codex/agents/scout.toml');
  fs.appendFileSync(scout, '\n# local change\n');
  assert.deepEqual(install({ ...options, upgrade: true }).manifest.preservedFiles, ['.codex/agents/scout.toml']);
  assert.match(fs.readFileSync(scout, 'utf8'), /local change/);
  assert.equal(fs.existsSync(path.join(root, '.claude')), false);
  assert.equal(fs.existsSync(path.join(root, '.codex/oathkeeper.config.toml')), false);
  const previousProfile = path.join(root, '.codex/oathbound.config.toml');
  const customProfile = '# perfil anterior personalizado\n';
  fs.writeFileSync(previousProfile, customProfile);
  const globalInstall = install({ ...options, global: true, upgrade: true });
  assert.equal(fs.readFileSync(previousProfile, 'utf8'), customProfile);
  assert.equal(globalInstall.manifest.files.some(file => file.path === '.codex/oathkeeper.config.toml'), false);
  const profilePath = path.join(root, '.codex/oathkeeper.config.toml');
  assert.equal(fs.existsSync(profilePath), false);
  const customized = '# Local Oathkeeper profile\n';
  fs.writeFileSync(profilePath, customized);
  const upgraded = install({ ...options, global: true, upgrade: true });
  assert.equal(upgraded.manifest.files.some(file => file.path === '.codex/oathkeeper.config.toml'), false);
  assert.equal(fs.readFileSync(profilePath, 'utf8'), customized);
});

test('global installation includes agents, skills, guards, and manifest without touching settings', t => {
  const root = fixtureDir('global-');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const settings = [
    '.claude/CLAUDE.md', '.claude/settings.json', '.gemini/GEMINI.md',
    '.gemini/config/GEMINI.md', '.gemini/config/hooks.json',
    '.gemini/config/skills.json', '.gemini/antigravity-cli/settings.json'
  ];
  for (const file of settings) {
    const full = path.join(root, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, 'local content\n');
  }

  for (const runner of ['claude', 'agy', 'all']) {
    const result = install({ root, global: true, runner, upgrade: true });
    const prefixes = [
      ...(runner === 'agy' ? [] : ['.claude/agents/', '.claude/skills/', '.claude/workflows/', '.oathbound/claude-hooks/']),
      ...(runner === 'claude' ? [] : ['.gemini/config/agents/', '.gemini/config/skills/'])
    ];
    for (const prefix of prefixes) {
      assert.ok(result.manifest.files.some((file: any) => file.path.startsWith(prefix)));
    }
    for (const file of result.manifest.files) {
      assert.ok(prefixes.some(prefix => file.path.startsWith(prefix)), file.path);
      const full = path.join(root, file.path);
      assert.equal(fs.lstatSync(full).isSymbolicLink(), false);
      assert.equal(sha256(fs.readFileSync(full)), file.sha256);
      assert.doesNotMatch(fs.readFileSync(full, 'utf8'), /__HOME__/);
    }
  }
  for (const file of settings) {
    assert.equal(fs.readFileSync(path.join(root, file), 'utf8'), 'local content\n');
  }
  const binName = process.platform === 'win32' ? 'oathbound-hook.exe' : 'oathbound-hook';
  const countSkillFiles = (dir: string) => walkAllFiles(dir)
    .filter(f => !/^SKILL\.(claude|agy|codex|opencode)\.md$/.test(path.basename(f)) && !f.endsWith(`${path.sep}agents${path.sep}openai.yaml`)).length;
  const skillFileCount = countSkillFiles(path.join(__dirname, '..', 'skills'));
  const claudeDefaultSkippedFiles = countSkillFiles(path.join(__dirname, '..', 'skills', 'refactor-safely'));
  const agyExclusiveSkillFileCount = walkAllFiles(path.join(__dirname, '..', 'agy', 'config', 'skills')).length;
  const claudeExclusiveSkillFileCount = walkAllFiles(path.join(__dirname, '..', 'claude', 'skills')).length;
  assert.equal(walkAllFiles(root).length, settings.length + 16 + 2 + skillFileCount * 2 - claudeDefaultSkippedFiles + agyExclusiveSkillFileCount + claudeExclusiveSkillFileCount + 1);
  assert.equal(fs.existsSync(path.join(root, '.claude/skills/refactor-safely')), false);
  assert.equal(fs.existsSync(path.join(root, '.gemini/config/skills/refactor-safely/SKILL.md')), true);
  assert.deepEqual(
    fs.readFileSync(path.join(root, claudeWorkflow)),
    fs.readFileSync(path.join(__dirname, '..', 'workflows/revisao-arquitetura.js'))
  );
  assert.equal(fs.existsSync(path.join(root, '.gemini/config/skills/agents-md-builder/SKILL.md')), true);
  assert.equal(fs.existsSync(path.join(root, '.claude/skills/agents-md-builder')), false);
  assert.deepEqual(
    fs.readFileSync(path.join(root, '.claude/skills/grill-me/SKILL.md')),
    fs.readFileSync(path.join(__dirname, '..', 'skills/grill-me/SKILL.claude.md'))
  );
  assert.deepEqual(
    fs.readFileSync(path.join(root, '.gemini/config/skills/grill-me/SKILL.md')),
    fs.readFileSync(path.join(__dirname, '..', 'skills/grill-me/SKILL.agy.md'))
  );
  assert.equal(fs.existsSync(path.join(root, '.claude/skills/grill-me/SKILL.agy.md')), false);
  assert.equal(fs.existsSync(path.join(root, '.gemini/config/skills/grill-me/SKILL.claude.md')), false);
  const smith = fs.readFileSync(path.join(root, '.claude/agents/smith.md'), 'utf8');
  const guard = path.join(root, `.oathbound/claude-hooks/${binName}`);
  assert.ok(smith.includes(`command: '"${guard.split(path.sep).join('/')}" destructive-guard'`));
  const witness = fs.readFileSync(path.join(root, '.claude/agents/witness.md'), 'utf8');
  assert.ok(witness.includes(`command: '"${guard.split(path.sep).join('/')}" destructive-guard'`));
  assert.ok(witness.includes(`command: '"${guard.split(path.sep).join('/')}" read-size-guard'`));
  assert.ok(fs.existsSync(path.join(root, '.gemini/config/agents/witness.md')));
  assert.ok(fs.existsSync(guard));
});

test('--project installation creates project structure and audit-docs without symlinks', t => {
  const projectRoot = fixtureDir('oathbound project test-');
  const fakeHome = fixtureDir('oathbound-home-test-');
  t.after(() => {
    fs.rmSync(projectRoot, { recursive: true, force: true });
    fs.rmSync(fakeHome, { recursive: true, force: true });
  });

  const res = install({
    root: projectRoot,
    homeDir: fakeHome,
    project: projectRoot,
    runner: 'all',
    auditDocs: true
  });

  assert.ok(fs.existsSync(res.manifestPath));
  assert.equal(res.manifestPath.endsWith('manifest.json'), true);

  const binName = process.platform === 'win32' ? 'oathbound-hook.exe' : 'oathbound-hook';
  assert.ok(fs.existsSync(path.join(projectRoot, '.claude', 'agents', 'assayer.md')));
  assert.equal(fs.existsSync(path.join(projectRoot, '.agents', binName)), false);
  assert.ok(fs.existsSync(path.join(projectRoot, '.agents', 'hooks.json')));
  assert.ok(fs.existsSync(path.join(projectRoot, '.agents', 'skills.json')));

  // Audit docs copied
  assert.ok(fs.existsSync(path.join(projectRoot, 'tools', 'audit-docs.ts')));
  assert.ok(fs.existsSync(path.join(projectRoot, 'tools', 'audit-docs.core.ts')));
  const smith = fs.readFileSync(path.join(projectRoot, '.claude', 'agents', 'smith.md'), 'utf8');
  assert.ok(smith.includes(`command: '"${projectRoot.split(path.sep).join('/')}/.claude/hooks/${binName}" destructive-guard'`));
  const legacyAgents = ['.claude/agents/oathkeeper.md', '.agents/agents/oathkeeper.md'];
  const customAgent = '# Local Oathkeeper agent\n';
  for (const file of legacyAgents) {
    assert.equal(fs.existsSync(path.join(projectRoot, file)), false);
    fs.writeFileSync(path.join(projectRoot, file), customAgent);
  }
  const upgraded = install({ root: projectRoot, homeDir: fakeHome, project: projectRoot, runner: 'all', upgrade: true });
  for (const file of legacyAgents) {
    assert.equal(fs.readFileSync(path.join(projectRoot, file), 'utf8'), customAgent);
    assert.equal(upgraded.manifest.files.some(entry => entry.path === file), false);
  }
  assert.deepEqual(
    fs.readFileSync(path.join(projectRoot, claudeWorkflow)),
    fs.readFileSync(path.join(__dirname, '..', 'workflows/revisao-arquitetura.js'))
  );
  const auditDocsConfigPath = path.join(projectRoot, 'tools', 'audit-docs.config.js');
  assert.ok(fs.existsSync(auditDocsConfigPath));
  const auditDocsConfigContent = fs.readFileSync(auditDocsConfigPath, 'utf8');
  assert.equal(auditDocsConfigContent.includes('caipora'), false);
  assert.equal(auditDocsConfigContent.includes('oathbound.dev'), false);

  const hooks = JSON.parse(fs.readFileSync(path.join(projectRoot, '.agents', 'hooks.json'), 'utf8'));
  assert.equal(hooks['rtk-rewrite'].PreToolUse[0].hooks[0].command, 'rtk hook antigravity');
  const hookPath = path.join(projectRoot, '.agents', 'hooks.json');
  const localHook = { type: 'command', command: 'local-hook' };
  hooks['rtk-rewrite'].PreToolUse[0].hooks = [
    { type: 'command', command: `"C:/project/.agents/${binName}" rtk-hook` },
    localHook,
  ];
  hooks.hooks = { PreToolUse: [{ matcher: 'Bash|PowerShell', hooks: [
    { type: 'command', command: 'rtk hook agy' },
  ] }] };
  fs.writeFileSync(hookPath, JSON.stringify(hooks));
  install({ project: projectRoot, homeDir: fakeHome, runner: 'agy', upgrade: true });
  const upgradedHooks = JSON.parse(fs.readFileSync(hookPath, 'utf8'));
  assert.deepEqual(upgradedHooks.hooks.PreToolUse, []);
  assert.deepEqual(upgradedHooks['rtk-rewrite'].PreToolUse[0].hooks.map((hook: any) => hook.command),
    [localHook.command, 'rtk hook antigravity']);

  // Zero symlinks
  for (const f of walkAllFiles(projectRoot)) {
    assert.equal(fs.lstatSync(f).isSymbolicLink(), false);
  }
});

test('--upgrade preserves local edits and cleans unmodified legacy agents', t => {
  const projectRoot = fixtureDir('oathbound-upgrade-test-');
  const fakeHome = fixtureDir('oathbound-home-test-');
  t.after(() => {
    fs.rmSync(projectRoot, { recursive: true, force: true });
    fs.rmSync(fakeHome, { recursive: true, force: true });
  });

  // First installation
  install({
    root: projectRoot,
    homeDir: fakeHome,
    project: projectRoot,
    runner: 'claude'
  });

  const agentPath = path.join(projectRoot, '.claude', 'agents', 'assayer.md');
  assert.ok(fs.existsSync(agentPath));
  const userEdit = '# Custom Assayer Content\n';
  fs.writeFileSync(agentPath, userEdit);

  // Registers one managed legacy agent and leaves another under local control.
  const legacyPath = path.join(projectRoot, '.claude', 'agents', 'mimic.md');
  fs.writeFileSync(legacyPath, '# Legacy Mimic\n');
  const localLegacy = path.join(projectRoot, '.claude', 'agents', 'qa.md');
  fs.writeFileSync(localLegacy, '# Local QA\n');
  const manifestPath = path.join(projectRoot, '.oathbound', 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  manifest.files.push({ path: '.claude/agents/mimic.md', sha256: sha256(fs.readFileSync(legacyPath)) });
  fs.writeFileSync(manifestPath, JSON.stringify(manifest));

  // Second installation with --upgrade
  install({
    root: projectRoot,
    homeDir: fakeHome,
    project: projectRoot,
    runner: 'claude',
    upgrade: true
  });

  // Checks that the user local edit was preserved
  assert.equal(fs.readFileSync(agentPath, 'utf8'), userEdit);

  // Checks that the unmodified legacy agent was cleaned up
  assert.equal(fs.existsSync(legacyPath), false);
  assert.equal(fs.readFileSync(localLegacy, 'utf8'), '# Local QA\n');
});

test('skill deduplication in --project moves existing loose copies to _disabled and updates skills.json', t => {
  const projectRoot = fixtureDir('oathbound-dedupe-proj-');
  const fakeHome = fixtureDir('oathbound-dedupe-home-');
  t.after(() => {
    fs.rmSync(projectRoot, { recursive: true, force: true });
    fs.rmSync(fakeHome, { recursive: true, force: true });
  });

  // Global already has the surgical-patch skill
  const globalSkill = path.join(fakeHome, '.claude', 'skills', 'surgical-patch', 'SKILL.md');
  fs.mkdirSync(path.dirname(globalSkill), { recursive: true });
  fs.writeFileSync(globalSkill, '# Global surgical-patch\n');

  // Project already had a loose local copy
  const looseProjectSkill = path.join(projectRoot, '.claude', 'skills', 'surgical-patch', 'SKILL.md');
  fs.mkdirSync(path.dirname(looseProjectSkill), { recursive: true });
  fs.writeFileSync(looseProjectSkill, '# Local loose edit\n');

  install({
    root: projectRoot,
    homeDir: fakeHome,
    project: projectRoot,
    runner: 'all'
  });

  // The loose copy must have moved to _disabled without losing content
  const disabledSkill = path.join(projectRoot, '.claude', 'skills', '_disabled', 'surgical-patch', 'SKILL.md');
  assert.ok(fs.existsSync(disabledSkill));
  assert.equal(fs.readFileSync(disabledSkill, 'utf8'), '# Local loose edit\n');
  assert.equal(fs.existsSync(looseProjectSkill), false);

  // .agents/skills.json must exclude _disabled and surgical-patch
  const skillsConfig = JSON.parse(fs.readFileSync(path.join(projectRoot, '.agents', 'skills.json'), 'utf8'));
  assert.ok(skillsConfig.exclude.includes('_disabled'));
  assert.ok(skillsConfig.exclude.includes('surgical-patch'));
});

test('preservation: preserves a pre-manifest file that differs from the template', t => {
  const projectRoot = fixtureDir('oathbound-preexist-test-');
  const fakeHome = fixtureDir('oathbound-home-test-');
  t.after(() => {
    fs.rmSync(projectRoot, { recursive: true, force: true });
    fs.rmSync(fakeHome, { recursive: true, force: true });
  });

  // Creates a project file before any installation (no existing manifest)
  const agentPath = path.join(projectRoot, '.claude', 'agents', 'assayer.md');
  fs.mkdirSync(path.dirname(agentPath), { recursive: true });
  const preExistingContent = '# Pre-existing assayer prior to manifest\n';
  fs.writeFileSync(agentPath, preExistingContent);
  const workflowPath = path.join(projectRoot, claudeWorkflow);
  fs.mkdirSync(path.dirname(workflowPath), { recursive: true });
  const localWorkflow = 'export const meta = { name: "revisao-arquitetura" };\nreturn "local";\n';
  fs.writeFileSync(workflowPath, localWorkflow);

  const res = install({
    root: projectRoot,
    homeDir: fakeHome,
    project: projectRoot,
    runner: 'claude'
  });

  // Must have preserved existing content
  assert.equal(fs.readFileSync(agentPath, 'utf8'), preExistingContent);

  // Customization is not listed among managed files.
  const manifest = JSON.parse(fs.readFileSync(res.manifestPath, 'utf8'));
  const record = manifest.files.find((f: any) => f.path === '.claude/agents/assayer.md');
  assert.equal(record, undefined);
  assert.ok(manifest.preservedFiles.includes('.claude/agents/assayer.md'));
  assert.ok(manifest.preservedFiles.includes(claudeWorkflow));
  assert.equal(fs.readFileSync(workflowPath, 'utf8'), localWorkflow);
  install({ root: projectRoot, homeDir: fakeHome, runner: 'claude', upgrade: true });
  assert.equal(fs.readFileSync(agentPath, 'utf8'), preExistingContent);
  assert.equal(fs.readFileSync(workflowPath, 'utf8'), localWorkflow);
});

test('deduplication preserves the entire directory on collision', t => {
  const projectRoot = fixtureDir('oathbound-collision-proj-');
  const fakeHome = fixtureDir('oathbound-collision-home-');
  t.after(() => {
    fs.rmSync(projectRoot, { recursive: true, force: true });
    fs.rmSync(fakeHome, { recursive: true, force: true });
  });

  const globalSkill = path.join(fakeHome, '.claude', 'skills', 'surgical-patch', 'SKILL.md');
  fs.mkdirSync(path.dirname(globalSkill), { recursive: true });
  fs.writeFileSync(globalSkill, '# Global surgical-patch\n');

  const disabledSkill = path.join(projectRoot, '.claude', 'skills', '_disabled', 'surgical-patch', 'SKILL.md');
  fs.mkdirSync(path.dirname(disabledSkill), { recursive: true });
  fs.writeFileSync(disabledSkill, '# Previous disabled content\n');

  const looseSkill = path.join(projectRoot, '.claude', 'skills', 'surgical-patch', 'SKILL.md');
  fs.mkdirSync(path.dirname(looseSkill), { recursive: true });
  fs.writeFileSync(looseSkill, '# New local loose content\n');

  install({
    root: projectRoot,
    homeDir: fakeHome,
    project: projectRoot,
    runner: 'all'
  });

  assert.equal(fs.readFileSync(disabledSkill, 'utf8'), '# Previous disabled content\n');
  const disabledDir = path.dirname(path.dirname(disabledSkill));
  const backupDir = fs.readdirSync(disabledDir).find((name: string) => name.startsWith('.local-backup-'));
  assert.ok(backupDir);
  const backupSkill = path.join(disabledDir, backupDir, 'surgical-patch', 'SKILL.md');
  assert.equal(fs.readFileSync(backupSkill, 'utf8'), '# New local loose content\n');
});

test('readExistingJson throws a clear error for invalid existing settings.json and preserves the file without overwriting', t => {
  const projectRoot = fixtureDir('oathbound-invalid-json-');
  const fakeHome = fixtureDir('oathbound-invalid-home-');
  t.after(() => {
    fs.rmSync(projectRoot, { recursive: true, force: true });
    fs.rmSync(fakeHome, { recursive: true, force: true });
  });

  const settingsPath = path.join(projectRoot, '.claude', 'settings.json');
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  const corruptContent = '{\n  "broken": unquoted_value\n';
  fs.writeFileSync(settingsPath, corruptContent);
  const relativeSkill = path.join('.claude', 'skills', 'surgical-patch', 'SKILL.md');
  const localSkill = path.join(projectRoot, relativeSkill);
  const globalSkill = path.join(fakeHome, relativeSkill);
  for (const file of [localSkill, globalSkill]) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'fixture');
  }

  assert.throws(
    () => {
      install({
        root: projectRoot,
        homeDir: fakeHome,
        project: projectRoot,
        runner: 'claude'
      });
    },
    (err: any) => {
      assert.ok(err.message.includes('Invalid JSON in existing file'));
      assert.ok(err.message.includes('settings.json'));
      return true;
    }
  );

  assert.equal(fs.readFileSync(settingsPath, 'utf8'), corruptContent);
  assert.equal(fs.readFileSync(localSkill, 'utf8'), 'fixture');
});

test('installs claude-exclusive skills from claude/skills and deduplicates against global ~/.claude/skills', t => {
  const sourceRoot = fixtureDir('claude-exclusive-src-');
  const projectRoot = fixtureDir('claude-exclusive-proj-');
  const fakeHome = fixtureDir('claude-exclusive-home-');
  t.after(() => {
    fs.rmSync(sourceRoot, { recursive: true, force: true });
    fs.rmSync(projectRoot, { recursive: true, force: true });
    fs.rmSync(fakeHome, { recursive: true, force: true });
  });

  fs.writeFileSync(path.join(sourceRoot, 'VERSION'), '0.0.0-test\n');
  const ext = process.platform === 'win32' ? '.exe' : '';
  const binName = `oathbound-hook-${process.platform}-${process.arch}${ext}`;
  const hookBin = path.join(sourceRoot, 'native', 'bin', binName);
  fs.mkdirSync(path.dirname(hookBin), { recursive: true });
  fs.writeFileSync(hookBin, 'stub');

  const claudeOnlySkill = path.join(sourceRoot, 'claude', 'skills', 'claude-only', 'SKILL.md');
  fs.mkdirSync(path.dirname(claudeOnlySkill), { recursive: true });
  fs.writeFileSync(claudeOnlySkill, '# Claude Only\n');

  const claudeAlsoGlobal = path.join(sourceRoot, 'claude', 'skills', 'claude-dedup', 'SKILL.md');
  fs.mkdirSync(path.dirname(claudeAlsoGlobal), { recursive: true });
  fs.writeFileSync(claudeAlsoGlobal, '# Claude Dedup\n');

  const globalExisting = path.join(fakeHome, '.claude', 'skills', 'claude-dedup', 'SKILL.md');
  fs.mkdirSync(path.dirname(globalExisting), { recursive: true });
  fs.writeFileSync(globalExisting, '# Global Copy\n');

  install({
    root: projectRoot,
    homeDir: fakeHome,
    project: projectRoot,
    runner: 'claude',
    sourceRoot
  });

  assert.equal(fs.existsSync(path.join(projectRoot, '.claude', 'skills', 'claude-only', 'SKILL.md')), true);
  assert.equal(fs.existsSync(path.join(projectRoot, '.claude', 'skills', 'claude-dedup', 'SKILL.md')), false);
});

test('--global skips loose agents and skills when plugin exists or --hooks-only is set', t => {
  const root = fixtureDir('oathbound-hooks-only-');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  fs.mkdirSync(path.join(root, '.claude', 'plugins', 'cache', 'oathbound'), { recursive: true });
  fs.mkdirSync(path.join(root, '.gemini', 'config', 'plugins', 'oathbound'), { recursive: true });

  const res = install({ root, global: true, runner: 'all', upgrade: true });
  const binName = process.platform === 'win32' ? 'oathbound-hook.exe' : 'oathbound-hook';

  assert.equal(fs.existsSync(path.join(root, '.oathbound', 'claude-hooks', binName)), true);
  assert.equal(fs.existsSync(path.join(root, '.claude', 'agents')), false);
  assert.equal(fs.existsSync(path.join(root, '.claude', 'skills')), false);
  assert.equal(fs.existsSync(path.join(root, claudeWorkflow)), false);
  assert.equal(fs.existsSync(path.join(root, '.gemini', 'config', 'agents')), false);
  assert.equal(fs.existsSync(path.join(root, '.gemini', 'config', 'skills')), false);
  assert.equal(res.manifest.files.length, 1);

  const root2 = fixtureDir('oathbound-hooks-flag-');
  t.after(() => fs.rmSync(root2, { recursive: true, force: true }));
  const res2 = install({ root: root2, global: true, runner: 'claude', hooksOnly: true });
  assert.equal(fs.existsSync(path.join(root2, '.oathbound', 'claude-hooks', binName)), true);
  assert.equal(fs.existsSync(path.join(root2, '.claude', 'agents')), false);
  assert.equal(fs.existsSync(path.join(root2, '.claude', 'skills')), false);
  assert.equal(fs.existsSync(path.join(root2, claudeWorkflow)), false);
  assert.equal(res2.manifest.files.length, 1);
});

test('--global --upgrade migrates legacy Oathbound JS hooks in Claude and Codex while preserving other hooks', t => {
  const root = fixtureDir('oathbound-migrate-hooks-');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const binName = process.platform === 'win32' ? 'oathbound-hook.exe' : 'oathbound-hook';
  const rootPosix = root.split(path.sep).join('/');

  // Claude legacy settings.json
  const claudeSettingsPath = path.join(root, '.claude', 'settings.json');
  fs.mkdirSync(path.dirname(claudeSettingsPath), { recursive: true });
  fs.writeFileSync(claudeSettingsPath, JSON.stringify({
    hooks: {
      PreToolUse: [
        { matcher: 'Bash|PowerShell', hooks: [{ type: 'command', command: 'rtk hook claude' }] },
        { matcher: '*', hooks: [
          { type: 'command', command: `node ${rootPosix}/.claude/hooks/agent-audit.js`, timeout: 5 },
          { type: 'command', command: 'custom-user-hook' }
        ] }
      ]
    }
  }, null, 2));

  install({ root, global: true, runner: 'claude', upgrade: true, hooksOnly: true });
  const migratedClaude = JSON.parse(fs.readFileSync(claudeSettingsPath, 'utf8'));
  assert.deepEqual(
    migratedClaude.hooks.PreToolUse.flatMap((g: any) => g.hooks.map((h: any) => h.command)),
    ['rtk hook claude', `"${rootPosix}/.oathbound/claude-hooks/${binName}" agent-audit`, 'custom-user-hook']
  );

  // Codex legacy hooks.json
  const codexHooksPath = path.join(root, '.codex', 'hooks.json');
  fs.mkdirSync(path.dirname(codexHooksPath), { recursive: true });
  fs.writeFileSync(codexHooksPath, JSON.stringify({
    hooks: {
      PreToolUse: [
        { matcher: '*', hooks: [
          { type: 'command', command: `node ${rootPosix}/.codex/hooks/agent-audit.js`, timeout: 5 },
          { type: 'command', command: `node ${rootPosix}/.codex/hooks/readonly-guard.js`, timeout: 5 },
          { type: 'command', command: 'custom-codex-hook' }
        ] },
        { matcher: 'Bash', hooks: [{ type: 'command', command: 'rtk hook codex' }] }
      ]
    }
  }, null, 2));

  install({ root, global: true, runner: 'codex', upgrade: true });
  assert.equal(fs.existsSync(path.join(root, '.codex', 'hooks', binName)), true);
  const migratedCodex = JSON.parse(fs.readFileSync(codexHooksPath, 'utf8'));
  const hookPath = `${rootPosix}/.codex/hooks/${binName}`;
  const codexBin = process.platform === 'win32' ? `& '${hookPath}'` : `"${hookPath}"`;
  assert.equal(migratedCodex.hooks.SubagentStart[0].hooks[0].command, `${codexBin} codex-agent-audit`);
  assert.equal(migratedCodex.hooks.SubagentStop[0].hooks[0].command, `${codexBin} codex-agent-audit`);
  assert.deepEqual(
    migratedCodex.hooks.PreToolUse.flatMap((g: any) => g.hooks.map((h: any) => h.command)),
    ['custom-codex-hook', 'rtk hook codex', `${codexBin} codex-subagent-guard`]
  );
});

test('Windows Codex reinstall replaces old native hooks and preserves custom settings', {
  skip: process.platform !== 'win32'
}, t => {
  const root = fixtureDir("codex John's $home-");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const hooksPath = path.join(root, '.codex', 'hooks.json');
  const hookPath = path.join(root, '.codex', 'hooks', 'oathbound-hook.exe').split(path.sep).join('/');
  const oldCommand = (name: string) => `"${hookPath.replace(/["`$\\]/g, '\\$&')}" ${name}`;
  const correctedCommand = (name: string) => `& '${hookPath.replaceAll("'", "''")}' ${name}`;
  const custom = { type: 'command', command: 'custom-codex-hook' };
  const rtk = { type: 'command', command: 'rtk hook codex' };
  const guard = {
    type: 'command', command: oldCommand('destructive-guard'), timeout: 7,
    statusMessage: 'Oathbound destructive command guard'
  };
  const start = { type: 'command', command: oldCommand('codex-agent-audit'), timeout: 9 };
  const stop = { type: 'command', command: `& "${hookPath}" codex-agent-audit`, statusMessage: 'My stop audit label' };
  fs.mkdirSync(path.dirname(hooksPath), { recursive: true });
  fs.writeFileSync(hooksPath, JSON.stringify({ hooks: {
    PreToolUse: [{ matcher: 'Bash', hooks: [custom, rtk, guard] }],
    SubagentStart: [{ hooks: [start] }],
    SubagentStop: [{ hooks: [stop] }]
  } }));
  const options = { root, global: true, runner: 'codex' as const, upgrade: true };

  install(options);
  const installed = fs.readFileSync(hooksPath, 'utf8');
  assert.deepEqual(JSON.parse(installed).hooks, {
    PreToolUse: [{ matcher: 'Bash', hooks: [
      custom,
      { ...rtk, statusMessage: 'RTK shell command rewrite' },
      { ...guard, command: correctedCommand('codex-subagent-guard'), statusMessage: 'Oathbound guard (subagents only)' }
    ] }],
    SubagentStart: [{ hooks: [{ ...start, command: correctedCommand('codex-agent-audit'), statusMessage: 'Oathbound subagent start audit' }] }],
    SubagentStop: [{ hooks: [{ ...stop, command: correctedCommand('codex-agent-audit') }] }]
  });
  install(options);
  assert.equal(fs.readFileSync(hooksPath, 'utf8'), installed);
  const legacyOptions = { ...options, ...parseArgs(['--global', '--runner', 'codex', '--upgrade', '--codex-session-wide-guard']) };
  install(legacyOptions);
  const legacy = fs.readFileSync(hooksPath, 'utf8');
  const expected = JSON.parse(installed);
  expected.hooks.PreToolUse[0].hooks[2].command = correctedCommand('destructive-guard');
  expected.hooks.PreToolUse[0].hooks[2].statusMessage = 'Oathbound guard (all agents)';
  assert.deepEqual(JSON.parse(legacy), expected);
  install(legacyOptions);
  assert.equal(fs.readFileSync(hooksPath, 'utf8'), legacy);
  install(options);
  assert.equal(fs.readFileSync(hooksPath, 'utf8'), installed);
});

test('CLI upgrade summarizes native binary changes without printing their bytes', t => {
  const { execFileSync } = require('node:child_process');
  const root = fixtureDir('oathbound-install-binary-diff-');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const binName = process.platform === 'win32' ? 'oathbound-hook.exe' : 'oathbound-hook';
  const source = path.join(root, binName);
  const original = Buffer.from([0x4d, 0x5a, 0x00, 0xff]);
  const updated = Buffer.from([0x4d, 0x5a, 0x00, 0xfe, 0x1b]);
  const installCli = (runner: string) => execFileSync(process.execPath, [
    path.join(__dirname, '..', 'tools', 'install.ts'), '--global', '--runner', runner, '--upgrade'
  ], { encoding: 'utf8', env: { ...process.env, HOME: root, USERPROFILE: root, OATHBOUND_NATIVE_BIN: source } });
  const runners = [
    ['claude', `.oathbound/claude-hooks/${binName}`],
    ['codex', `.codex/hooks/${binName}`]
  ];
  fs.writeFileSync(source, original);
  for (const [runner, relative] of runners) {
    installCli(runner);
    assert.deepEqual(fs.readFileSync(path.join(root, relative)), original);
  }

  fs.writeFileSync(source, updated);
  for (const [runner, relative] of runners) {
    const output = installCli(runner);
    assert.doesNotMatch(output, /[\u0000\u001b\ufffd]/u, `${runner} must not print binary bytes`);
    assert.ok(output.includes(`diff ${relative}: binary file differs (4 -> 5 bytes)`), output);
    assert.deepEqual(fs.readFileSync(path.join(root, relative)), updated);
  }

  const localAgent = path.join(root, '.codex', 'agents', 'scout.toml');
  fs.appendFileSync(localAgent, '\n# keep this local comment\n');
  const localContent = fs.readFileSync(localAgent, 'utf8');
  const output = installCli('codex');
  assert.match(output, /diff \.codex\/agents\/scout\.toml \(lines /);
  assert.match(output, /^    -# keep this local comment$/m);
  assert.doesNotMatch(output, /binary file differs/);
  assert.equal(fs.readFileSync(localAgent, 'utf8'), localContent);
});

test('--prune requires --global and removes old versions only when --prune is passed', t => {
  assert.throws(
    () => parseArgs(['--project', '.', '--prune']),
    /--prune is only available for global installations/
  );

  const root = fixtureDir('oathbound-install-prune-');
  const sourceRoot = fixtureDir('oathbound-install-prune-src-');
  t.after(() => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(sourceRoot, { recursive: true, force: true });
  });

  fs.writeFileSync(path.join(sourceRoot, 'VERSION'), '0.50.0-alpha.56\n');
  const ext = process.platform === 'win32' ? '.exe' : '';
  const binName = `oathbound-hook-${process.platform}-${process.arch}${ext}`;
  const hookBin = path.join(sourceRoot, 'native', 'bin', binName);
  fs.mkdirSync(path.dirname(hookBin), { recursive: true });
  fs.writeFileSync(hookBin, 'stub');

  const cacheDir = path.join(root, '.claude', 'plugins', 'cache', 'oathbound', 'oathbound');
  const oldCache = path.join(cacheDir, '0.50.0-alpha.55');
  const newCache = path.join(cacheDir, '0.50.0-alpha.56');
  fs.mkdirSync(oldCache, { recursive: true });
  fs.mkdirSync(newCache, { recursive: true });

  // Without --prune, old version remains untouched.
  const withoutPrune = install({ root, global: true, runner: 'claude', upgrade: true, hooksOnly: true, sourceRoot });
  assert.equal((withoutPrune as any).prune, undefined);
  assert.equal(fs.existsSync(oldCache), true);

  // With --prune, old version is removed while kept version stays.
  const withPrune = install({ root, global: true, runner: 'claude', upgrade: true, hooksOnly: true, prune: true, sourceRoot });
  assert.equal((withPrune as any).prune.removed.length, 1);
  assert.equal(fs.existsSync(oldCache), false);
  assert.equal(fs.existsSync(newCache), true);
});

test('install respects install-config.json, host plugins, and project _disabled moves for excluded skills', t => {
  const home = fixtureDir('oathbound-cfg-home-');
  const project = fixtureDir('oathbound-cfg-proj-');
  t.after(() => {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(project, { recursive: true, force: true });
  });

  fs.mkdirSync(path.join(home, '.oathbound'), { recursive: true });
  fs.writeFileSync(path.join(home, '.oathbound', 'install-config.json'), JSON.stringify({
    excludeSkills: ['incident-postmortem'],
    runners: {
      agy: { excludeSkills: ['create-adr'] },
      claude: { includeSkills: ['refactor-safely'] }
    }
  }));
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({
    enabledPlugins: { 'commit-commands@claude-plugins-official': true }
  }));

  // Seed loose copies that should move to _disabled when excluded in project mode.
  const looseClaudeCommit = path.join(project, '.claude', 'skills', 'git-commiter', 'SKILL.md');
  fs.mkdirSync(path.dirname(looseClaudeCommit), { recursive: true });
  fs.writeFileSync(looseClaudeCommit, 'local commit skill\n');
  const looseAgyAdr = path.join(project, '.agents', 'skills', 'create-adr', 'SKILL.md');
  fs.mkdirSync(path.dirname(looseAgyAdr), { recursive: true });
  fs.writeFileSync(looseAgyAdr, 'local adr skill\n');

  install({ project, runner: 'all', homeDir: home });

  assert.equal(fs.existsSync(path.join(project, '.claude/skills/refactor-safely/SKILL.md')), true);
  assert.equal(fs.existsSync(path.join(project, '.claude/skills/git-commiter')), false);
  assert.equal(fs.existsSync(path.join(project, '.claude/skills/_disabled/git-commiter/SKILL.md')), true);
  assert.equal(fs.existsSync(path.join(project, '.claude/skills/incident-postmortem')), false);
  assert.equal(fs.existsSync(path.join(project, '.agents/skills/create-adr')), false);
  assert.equal(fs.existsSync(path.join(project, '.agents/skills/_disabled/create-adr/SKILL.md')), true);
  const skillsJson = JSON.parse(fs.readFileSync(path.join(project, '.agents/skills.json'), 'utf8'));
  assert.ok(skillsJson.exclude.includes('create-adr'));
  assert.ok(skillsJson.exclude.includes('incident-postmortem'));
});

test('global --disable-builtins disables conflicting Claude plugins and Codex system skills while preserving local entries', t => {
  const root = fixtureDir('oathbound-disable-builtins-');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude', 'settings.json'), JSON.stringify({
    model: 'sonnet',
    enabledPlugins: { 'oathbound@oathbound': true, 'commit-commands@claude-plugins-official': true }
  }, null, 2) + '\n');

  fs.mkdirSync(path.join(root, '.codex'), { recursive: true });
  fs.writeFileSync(path.join(root, '.codex', 'config.toml'), [
    'model = "gpt-6.2-sol"',
    '',
    '[[skills.config]]',
    "path = 'C:\\\\Users\\\\test\\\\.codex\\\\skills\\\\.system\\\\review-agent\\\\SKILL.md'",
    'enabled = true',
    '',
    '[[skills.config]]',
    "path = 'C:\\\\Users\\\\test\\\\.codex\\\\skills\\\\.system\\\\skill-creator\\\\SKILL.md'",
    'enabled = true',
    ''
  ].join('\n'));

  install({ root, global: true, runner: 'claude', disableBuiltins: true });
  const claudeSettings = JSON.parse(fs.readFileSync(path.join(root, '.claude', 'settings.json'), 'utf8'));
  assert.equal(claudeSettings.model, 'sonnet');
  assert.equal(claudeSettings.enabledPlugins['oathbound@oathbound'], true);
  assert.equal(claudeSettings.enabledPlugins['commit-commands@claude-plugins-official'], false);
  assert.equal(claudeSettings.enabledPlugins['code-simplifier@claude-plugins-official'], false);
  assert.equal(fs.existsSync(path.join(root, '.claude/skills/refactor-safely/SKILL.md')), true);

  install({ root, global: true, runner: 'codex', disableBuiltins: true });
  const codexToml = fs.readFileSync(path.join(root, '.codex', 'config.toml'), 'utf8');
  assert.match(codexToml, /review-agent\\\\SKILL\.md'\r?\nenabled = false/);
  assert.match(codexToml, /skill-creator\\\\SKILL\.md'\r?\nenabled = true/);
});
