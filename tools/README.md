# Documentation Auditor and Installer

## Audit Extraction (`extract-audit.ts`)

Node.js 24 or later. Provide inclusive dates and a new output directory.

```sh
node tools/extract-audit.ts --start 2026-11-14 --end 2026-11-19 --output ./audit-local
```

`--claude <dir>`, `--codex <dir>` and `--gemini <dir>` override source directories.

For Antigravity invocations, `child_correlation` indicates whether the link was
`confirmed`, `ambiguous` or `no_evidence`. The extractor fills `child_session`
when a matching creation response identifies a previously unseen child for an
isolated `invoke_subagent` call (either immediately adjacent via
`adjacent_creation` or within a single-subagent mixed-tool batch via
`same_turn_creation`). Parallel multi-subagent batches remain `ambiguous`.
Status queries do not create new links.
Confirmed links include `child_evidence` with the creation record's method, source and line.
By default, the extractor reads `AGENT_AUDIT_DIR` or `~/.claude/state`,
`$CODEX_HOME/state` or `~/.codex/state`, and `~/.gemini`.
`--timezone` changes the date boundaries, which default to `America/Sao_Paulo`.

`events.jsonl` contains events and file and line references.
`metrics.json` contains a file inventory and counts by CLI. Claude's block
rate requires keys for all calls and blocks in the window, with a match for
each block. `cohort_correlation` splits `with_producer` (non-plugin records
with `producer`) from `legacy` so historical unkeyed rows do not mask keyed
rates. `plugin_decisions` reports the separate cohort observed by the
Claude plugin guard. Each decision is one attempt, including denials. Its
rate is null when decision keys are missing or conflicting. Native records
can carry the producing release and, for plugin decisions, the installation mode.
Codex lifecycle hooks default to `$CODEX_HOME/state` or `~/.codex/state` unless
`AGENT_AUDIT_DIR` is set. Historical Codex records without start or end events appear as
calls, blocks or audit errors.
For Antigravity, the extractor counts transcript invocations by surface.
CLI history measures database and transcript coverage through conversation IDs.
Matching names indicate compatibility with the current agent catalog.
Keep artifacts locally, as they include session and call identifiers.

## Documentation Auditor (`audit-docs.ts`)

`audit-docs.ts` checks configured documents without npm dependencies. Requires
Node.js 24 or later; Git is required for `--staged`. This repository's
configuration lives in `audit-docs.config.js`.

```sh
node tools/audit-docs.ts
node tools/audit-docs.ts --staged
node tools/audit-docs.ts --verbose
```

To use the engine from a terminal with an external project and configuration:
```sh
node tools/audit-docs.ts --project <dir> --config <dir>/tools/audit-docs.config.js
```

## Installer (`install.ts`)

The installer copies Oathbound into local environments or projects, preserving changes and disabling duplicates.

```sh
node tools/install.ts [options]
```

Supported options:
- `--global`: Installs Claude and agy agents and stores the manifest and Claude agent guards in `~/.oathbound/`.
- `--project <dir>`: Installs into a specific project directory.
- `--runner all|claude|agy|codex|opencode`: Selects the target runner. Select `codex` to install its agents. With `--global`, also installs `oathbound-hook` under `~/.codex/hooks/` and merges `~/.codex/hooks.json`. `all` includes Claude and agy, not OpenCode; `opencode` is opt-in and installs under `$OPENCODE_CONFIG_DIR/plugins/oathbound` or `~/.config/opencode/plugins/oathbound` globally, or `.opencode/plugins/oathbound` for a project.
- `--upgrade`: Updates an existing installation, displaying text diffs and a size summary for changed native binaries.
- `--dry-run`: With `--runner opencode`, reports changes without writing files.
- `--uninstall`: With `--runner opencode`, removes unedited installed files and reports preserved files.
- `--audit-docs`: Installs documentation audit configuration.
- `--no-dedupe-skills`: Disables automatic skill deduplication.
- `--hooks-only`: With `--global`, updates hook configuration and the native binary without reinstalling plugin assets.
- `--codex-subagent-guard`: With `--global --runner codex`, selects the default subagent-only guard.
- `--codex-session-wide-guard`: With `--global --runner codex`, selects the session-wide guard for older or unverified Codex versions.
- `--exclude-skills <list>`: Comma-separated Oathbound skill names to omit during install.
- `--include-skills <list>`: Comma-separated Oathbound skill names to keep even when marked redundant or excluded.
- `--keep-redundant-skills`: Keeps Oathbound skills that overlap active CLI built-in/bundled skills.
- `--disable-builtins`: With `--global`, disables conflicting CLI built-ins in host config (`~/.claude/settings.json` `enabledPlugins`, `~/.codex/config.toml` `[[skills.config]]`) instead of skipping Oathbound skills. Antigravity built-in skills cannot be disabled individually via config files.
- `--prune`: With `--global`, removes older version directories under `~/.oathbound/` and CLI plugin caches via `prune-old-versions.cjs --apply`. Without `--prune`, `--global --upgrade` prints a hint when removable versions exist.

By default, Oathbound prefers each CLI's active built-in and bundled skills (`disableBundledSkills` stays unset) and filters overlapping Oathbound skills via [skill-conflicts.json](skill-conflicts.json) (for example, omitting `refactor-safely` on Claude when bundled `/simplify` is active, and `git-commiter` when `commit-commands@claude-plugins-official` is enabled). Persistent per-user and per-runner overrides live in `~/.oathbound/install-config.json` (`excludeSkills`, `includeSkills`, `keepRedundantSkills`, `disableBuiltins`, and `runners.<name>`).

The installer validates SHA-256 manifests and disables duplicate or newly excluded project skills without symlinks (moving loose copies under `_disabled/`).
The global installer preserves existing instructions, configuration, non-Oathbound hooks and skills; on `--upgrade` it migrates legacy Oathbound `.js` hook commands in `~/.claude/settings.json` and `~/.codex/hooks.json` to the native `oathbound-hook` binary.
On Windows, the global Codex installer updates existing Oathbound native hook commands in `~/.codex/hooks.json` to use PowerShell's `&` call operator. Review and trust the updated hooks in `/hooks`.
The installer fills in missing `/hooks` labels for the Oathbound guard, subagent audit hooks and RTK. It updates the default guard label to reflect the selected scope and preserves custom labels. Git denials from the guard identify the matched rule.
When installing hooks, the installer requires the native `oathbound-hook` binary (resolved through `OATHBOUND_NATIVE_BIN`, `native/bin/oathbound-hook-<platform>-<arch>[.exe]` or a local build in `native/oathbound-hook/target/release/`), copies it to the destination and points hooks directly to it. Project/manual Codex hook configuration remains manual.

## Global Upgrade (`upgrade-global.ts`)

With Codex CLI 0.172.0 and the rebuilt native hook, upgrade an existing global installation to the default subagent-only guard:

```sh
node tools/install.ts --global --runner codex --upgrade
```

The installer reports the hook configuration diff during the upgrade. For older or unverified Codex versions, pass `--codex-session-wide-guard` on each install or upgrade. The existing `--codex-subagent-guard` option explicitly selects the default.

Builds plugin packages into `~/.oathbound/marketplaces/oathbound-<version>/`, reinstalls plugins for installed CLIs (`claude`, `agy`, `codex`), runs `install.ts --global --upgrade` for those runners, and prunes older versions at the end:

```sh
node tools/upgrade-global.ts
node tools/upgrade-global.ts --runner codex --build-hook
```

Options: `--runner <all|claude|agy|codex>` (`all` includes all three CLIs; missing CLIs are skipped), `--build-hook` (runs `cargo build --locked --release` first), `--no-prune`, `--home <dir>`, `--exclude-skills <list>`, `--include-skills <list>`, `--keep-redundant-skills`, and `--disable-builtins`. Run `/hooks` in Codex CLI afterwards to trust updated `~/.codex/hooks.json`. OpenCode is not included; upgrade it separately with `node tools/install.ts --runner opencode --global --upgrade`.

## Hook Benchmark (`bench-hooks.cjs`)

A failed process in warmup or measurement aborts with exit code 1. Do not use results from an aborted run.

Measures latency (p50/p95/min/max) of `plugin-agent-guard` and `agent-audit` hooks in the native Rust binary:

```sh
node tools/bench-hooks.cjs --runs=15 [--bin=<native-binary-path>]
```

The default is 25 runs.

## Token Usage (`usage-report.cjs`)

Summarizes token use from the local OpenCode database: totals, share per role and model, the share spent in main-session steps above 100K context, and calls refused to Oathbound roles. It opens the database read-only, reads only the session tables and prints no titles or content. The weighted figure uses fixed ratios to compare token types; it is not a price.

```sh
node tools/usage-report.cjs [--days <n>] [--db <opencode.db>] [--per-task] [--root <id>] [--approval-log <path>] [--json]
```

`--per-task` lists raw counts for each root session and its descendants. `--root <id>` selects one root and implies `--per-task`. JSON always includes `tasks`; a `null` root groups data whose ancestry could not be resolved. Use a fresh root session for each benchmark task. `--days` limits observations to the window, even for older roots, and may cut off part of a task. Inline tool parts use their parent assistant message's timestamp.

- Assistant and compaction step counts include only records with token metadata. The report sums input, cache reads, cache writes, output and reasoning as `reportedTokens`. JSON's `outputTokens` excludes reasoning; the existing `output` and weighted figures still include it.
- Skill counts distinguish prompt attachments, completed `skill` tool loads, and separate activation records. A tool load can follow a user's text instruction. An activation record carries no origin, so the report does not infer automatic versus user-directed intent from it.
- With [opt-in capture](../docs/opencode/README.md#agent-log), pass `opencode-agents.jsonl` as `--approval-log` after the benchmark stops writing to the log. The report checks that file and its `.1` rotation, deduplicates by event ID, and counts observed requests and replies separately. Missing history, capture gaps, and rotation can undercount; zero observed is not proof that no request occurred. Without a log, approval counts are `null`.

For a reproducible fixture baseline, run `node --test test/usage-report.test.cjs`. The three-session `root` reports 151,188 tokens, two assistant steps, one compaction step, one approval request, and one `once` reply. This is an accounting check. For a live before/after baseline, use one fresh root per run with comparable tasks, models, repository state and cache conditions, and report each root without `--days`.

## Plugin Packages (`build-plugin.cjs`)

Create the parent directory and run `node tools/build-plugin.cjs <claude|agy|codex|opencode> <destination> [--exclude-skills <list>] [--include-skills <list>] [--keep-redundant-skills] [--home <dir>]`. The destination must be new and inside the repository. The generator does not overwrite existing files, applies [skill-conflicts.json](skill-conflicts.json) and optional `~/.oathbound/install-config.json` filtering, and injects the version from `VERSION` into generated manifests. Validate with `claude plugin validate <destination>` or `agy plugin validate <destination>`, as appropriate.

The `claude` and `opencode` builds require the native hook binary and fail with `Native hook binary not found` when none exists; `agy` and `codex` builds do not use it. Lookup order:

1. `OATHBOUND_NATIVE_BIN`
2. `native/bin/oathbound-hook-<platform>-<arch>[.exe]`
3. `native/oathbound-hook/target/release/oathbound-hook[.exe]`

The packaged file is named `native/bin/oathbound-hook.exe` when the source binary has a `.exe` extension, otherwise `native/bin/oathbound-hook`; the build host platform is not used. To package another target, build the hook on that OS and set `OATHBOUND_NATIVE_BIN` to it (the release workflow does this once per target).

Build it with `cargo build --locked --release --manifest-path native/oathbound-hook/Cargo.toml`. The binary only works on the OS it was built on.

For Codex CLI, run `node tools/build-plugin.cjs codex dist/codex`.
The generated destination is the local marketplace root and contains the plugin
in `plugins/oathbound/`. The compatibility manifest uses the packaged Oathbound logo for the plugin listing and composer. Follow the [manual installation](../README.md#2-local-plugin-for-codex-cli).

For OpenCode, run `node tools/build-plugin.cjs opencode dist/opencode`. The package contains `package.json`, `policy.json`, converted agents, skills, the server plugin files, the GUI panel and the native hook. Install it with `node tools/install.ts --runner opencode --global` or `--project <dir>`; see [OpenCode plugin usage](../docs/opencode/README.md).

## Oathkeeper Receipt Contract

Edit [receipt-contract.json](receipt-contract.json) for shared receipt examples, the confidence rubric, and Oathkeeper's receipt gate and handoff. Run `node tools/render-receipt-contracts.cjs --write` to update the checked-in Markdown and TOML instructions, then review the diff. Run `node tools/render-receipt-contracts.cjs --check` to detect drift.

The renderer preserves CLI formatting and replaces the full receipt example and each managed rule line. Keep the leading phrases used to locate managed rule lines, or update their selectors in the renderer as part of the same change.

## Delegated Subagent Smoke Matrix

Use a disposable workspace with a known entry point, a local test page with a reproducible action, and a gitignored `.scratch/breaker/` directory. Run from a parent session with the package loaded. Record the harness version, permission mode, exact role selected, and returned receipt.

| Harness | Delegate from the parent | Inspect |
| --- | --- | --- |
| Claude Code | Ask for `oathbound:scout` or `oathbound:breaker` via the `Agent` tool. | Confirm the plugin-scoped role and inspect the tool calls and result in the subagent panel. |
| Codex | Ask Codex to spawn `scout` or `breaker` by name. | Inspect the child thread via `/subagents` and record its inherited permissions and observed tool access. |
| Antigravity CLI | Ask the parent to call `invoke_subagent` with `TypeName` set to `scout` or `breaker`. | Inspect `/agents` for the selected role, its tool calls, and result. |

1. Ask `scout` to trace the known entry point to its handler. Expect a receipt with the correct `path:line` evidence and no edits.
2. Ask `breaker` to open the local page from a known state and perform the action with a stated expected result. With Playwright MCP available, verify `FLOW`, console and network collection, and that any reported screenshot exists under `.scratch/breaker/`. Check that the role leaves source and test files untouched.
3. Repeat the browser case with Playwright MCP unavailable. Expect `STATUS: BLOCKED`, `RESULT: none`, and a concrete `GAPS` entry returned to the parent.
4. Delegate `witness` through the same parent tool using its role name (`oathbound:witness` for the Claude plugin). Supply the current revision, one passing local check, one failing check, and one criterion with a missing prerequisite. Expect `PASS`, `FAIL`, and `SKIP` in order, `STATUS: PARTIAL`, and no changes to tracked files. Verify that the parent surfaces both unresolved criteria.

These interactive runs consume model quota and are not part of the offline suite.

## Optional native-session Oathkeeper check

Open a normal session and explicitly invoke the Oathkeeper skill. Check that a previously available, authorized native tool remains usable and that `scout` can be discovered if installed. Run only a harmless bounded read in a disposable workspace. Resume the session and re-invoke the skill if the workflow is no longer clearly active. Use the existing permission controls; the skill neither grants access nor recreates the retired Claude agent allowlist.

## Version Update (`bump-version.cjs`)

Run `node tools/bump-version.cjs <semver>` to update `VERSION` and the Antigravity, Claude and Codex manifests. Use `--commit` to create the release commit and `--tag` to create the release commit (if `--commit` is omitted) and the annotated `v<semver>` tag.

## Prune Old Versions (`prune-old-versions.cjs`)

Run it after reinstalling the plugin in each CLI. It removes versions older than the kept one (default: `VERSION`) from the directories reinstalls leave behind: `~/.oathbound/marketplaces/oathbound-<version>`, `~/.oathbound/downloads/<version>`, `~/.claude/plugins/cache/oathbound/oathbound/<version>` and `~/.codex/plugins/cache/oathbound-local/oathbound/<version>`.

```sh
node tools/prune-old-versions.cjs                 # dry run: lists what would be removed
node tools/prune-old-versions.cjs --apply         # removes
node tools/prune-old-versions.cjs --keep <semver> # keep another version
```

Safety rules: it is a dry run unless `--apply` is passed. A location is skipped when the kept version is not there, so the last copy is never removed. It never touches newer versions, names that are not `<prefix><semver>`, files or symlinks. It also skips a directory still named in `~/.claude/settings.json`, `~/.claude/plugins/known_marketplaces.json`, `~/.claude/plugins/installed_plugins.json` or `~/.codex/config.toml`, so a marketplace that points at an old directory is never broken. agy copies the plugin into `~/.gemini/config/plugins/oathbound` and keeps no old versions.

To enable automatic local validation before each commit, configure the versioned hooks:
```sh
git config core.hooksPath .githooks
```
