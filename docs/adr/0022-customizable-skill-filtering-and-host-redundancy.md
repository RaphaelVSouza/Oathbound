---
status: Accepted
date: 2026-12-04
decision-makers: [Raphael Vieira]
consulted: []
informed: []
---

<!-- Guide: docs/adr/como-escrever-adr.md. Target reading time: 5 to 10 minutes. -->

# 0022 - Customizable Skill Filtering and Host-Native Preference

## Context and Problem Statement

Oathbound distributes portable and harness-exclusive skills across Claude Code, Antigravity (`agy`), and Codex CLI via `tools/build-plugin.cjs`, `tools/install.ts`, and `tools/upgrade-global.ts`. Each host CLI also ships provider-adapted built-in, bundled, or official skills (for example, Claude Code's bundled `/simplify` overlapping Oathbound's `refactor-safely`, or optional `commit-commands@claude-plugins-official` overlapping `git-commiter`). Previously, `tools/install.ts` only deduplicated same-named loose project skills against global directories, while `tools/build-plugin.cjs` always packaged all skills without per-install customization or cross-name redundancy filtering.

## Decision Drivers

- Prefer each CLI's provider-adapted built-in and bundled skills by default without disabling Claude Code bundled skills (`disableBundledSkills` stays unset).
- Avoid installing redundant Oathbound skills even when the host capability uses a different name.
- Allow each installation and plugin build to customize included/excluded skills persistently and via CLI flags without modifying tracked repository files.
- Keep `tools/build-plugin.cjs` and `tools/install.ts` skill selection identical for matching inputs (`claude` and `agy` parity).

## Considered Options

- Keep shipping all Oathbound skills unconditionally and rely on manual post-install cleanup.
- Disable host built-ins and bundled skills by default on Oathbound install.
- Prefer active host built-ins by default, filter redundant Oathbound skills from a declarative conflict map (`tools/skill-conflicts.json`), and expose per-install customization flags plus an opt-in `--disable-builtins` switch.

## Decision Outcome

Chosen option: **"Prefer active host built-ins, filter redundant Oathbound skills declaratively, and expose per-install customization"**, because it prevents cross-name skill confusion while respecting provider-tuned CLI capabilities and preserving user configuration across upgrades.

1. **Declarative conflict catalog (`tools/skill-conflicts.json`)**: Maps each runner (`claude`, `codex`, `agy`) to Oathbound skills that overlap active host capabilities (`kind: "bundled"` or `kind: "plugin"`), plus opt-in `builtinDisableTargets`.
2. **Shared resolution (`tools/skill-selection.cjs`)**: `resolveExcludedSkills` merges host state (`~/.claude/settings.json`), optional user config (`~/.oathbound/install-config.json`), CLI flags (`--exclude-skills`, `--include-skills`, `--keep-redundant-skills`, `--disable-builtins`), and `tools/skill-conflicts.json`. Explicit `--include-skills` always wins over exclusions.
3. **Default behavior**: Host bundled skills stay active. On `claude`, `refactor-safely` is skipped when bundled `/simplify` is active (`disableBundledSkills !== true`), and `git-commiter` is skipped when `commit-commands@claude-plugins-official` is enabled.
4. **Opt-in built-in disabling (`--disable-builtins`)**: Available for `--global` installations when a user explicitly wants Oathbound's skills over CLI built-ins (disables `builtinDisableTargets` plugins in Claude `settings.json` or system skills in Codex `config.toml` while preserving unrelated entries and printing diffs; Antigravity built-in skills cannot be disabled individually via files).
5. **Symmetric integration**: `tools/build-plugin.cjs`, `tools/install.ts`, and `tools/upgrade-global.ts` all consume `resolveExcludedSkills`. Project installs move newly excluded loose skills under `.claude/skills/_disabled/` or `.agents/skills/_disabled/`.

### Consequences

- **Good:** Cross-name overlaps (such as `refactor-safely` vs Claude `/simplify`) are avoided automatically while keeping bundled skills enabled.
- **Good:** Installations and plugin builds can be tailored per host or per project and preserved across `upgrade-global.ts` runs via `~/.oathbound/install-config.json`.
- **Bad:** Default `claude` package builds omit skills marked redundant with active bundled capabilities — _mitigation:_ pass `--keep-redundant-skills` or `--include-skills <list>` when a full unopinionated bundle is needed.
- **Neutral:** `VERSION`, `CHANGELOG.md`, `tools/README.md`, and `test/` assertions are updated in the same delivery.

### Confirmation

- `node --test "test/*.test.ts" "test/*.test.cjs" "test/*/*.test.js"` passes, including tests for `skill-conflicts.json`, `install-config.json`, `--exclude-skills`, `--include-skills`, `--keep-redundant-skills`, `--disable-builtins`, and `upgrade-global` forwarding.
- `node tools/audit-docs.ts` reports 0 violations.
- `node --test test/repo-eol.test.cjs` confirms LF line endings.

## References

- [ADR-0008: Layered Portability and Harness-Exclusive Skills](0008-portable-and-harness-exclusive-skills.md)
- [Skill conflicts catalog](../../tools/skill-conflicts.json)
- [Skill selection helper](../../tools/skill-selection.cjs)
- [Plugin builder](../../tools/build-plugin.cjs)
- [Installer](../../tools/install.ts)
- [Global upgrader](../../tools/upgrade-global.ts)
