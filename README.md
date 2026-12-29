# Oathbound

![Oathbound — Sworn agents. Audited work.](assets/readme-banner.svg)

A portable set of governance, execution rules, specialized subagents, deterministic hook guardrails, audit trails and engineering skills for CLI-based AI assistants.

Documentation, prompts and diagnostics use English. Existing file paths, command flags, machine identifiers and JSON schema keys remain unchanged for compatibility. No renaming or migration is required.

- **Stage:** alpha / incomplete, with prototypes under calibration (version in [VERSION](VERSION) and history in [CHANGELOG.md](CHANGELOG.md)).
- **Stack:** native TypeScript and JavaScript on **Node.js 24+** (native type stripping, no build step and no external dependencies; CI runs Node.js 26.13.1 and Rust 1.100.0).
- **Supported targets:** **Claude Code** (`claude`), **Antigravity CLI** (`agy`) **Codex CLI** (plugin, agents and optional hooks), and **Hermes Agent** (`hermes`, portable skills only).

---

## What the Project Does

1. **Governance Rules:** `oathkeeper` applies the shared workflow as an explicitly invoked skill in the native Claude Code, Antigravity CLI, or Codex session. Each project defines its local exceptions.
2. **Specialized Subagents:** `oathkeeper` coordinates eight subagents. `scout` maps code, `scholar` researches sources, `scribe` maintains docs, `smith` implements changes, `assayer` reviews diffs, `sentinel` audits security, `breaker` tests browser journeys, and `witness` independently runs agreed acceptance checks. [Witness decision and contract](docs/adr/0021-independent-acceptance-verification.md)

   ![Icons for Scout, Scholar, Scribe, Smith, Assayer, Sentinel, Breaker, and Witness](assets/readme-agents.svg)

   [Witness icon](assets/witness.svg)

3. **Engineering Skills:** [`api-contract-design`](skills/api-contract-design/SKILL.md), [`architecture-advisor`](skills/architecture-advisor/SKILL.md), [`chaos-engineering`](skills/chaos-engineering/SKILL.md), [`create-adr`](skills/create-adr/SKILL.md), [`create-spec`](skills/create-spec/SKILL.md), `diagnosing-bugs`, `grill-me`, [`incident-postmortem`](skills/incident-postmortem/SKILL.md), [`make-guidelines`](skills/make-guidelines/SKILL.md), `migration`, [`observability`](skills/observability/SKILL.md), [`receiving-review`](skills/receiving-review/SKILL.md), [`refactor-safely`](skills/refactor-safely/SKILL.md), `surgical-patch`, [`tdd`](skills/tdd/SKILL.md), [`test-strategy`](skills/test-strategy/SKILL.md) and [`variant-analysis`](skills/variant-analysis/SKILL.md). The [`appsec-reference`](skills/appsec-reference/SKILL.md) reference skill backs `sentinel`. The package also ships the workflow skills [`oathkeeper`](skills/oathkeeper/SKILL.md), [`git-commiter`](skills/git-commiter/SKILL.md) and the agy-only skill `agents-md-builder`. Skills with CLI-specific tools support an optional `SKILL.<runner>.md` override (ADR 0006). `scribe` loads `create-adr` and `create-spec` on demand.
4. **Deterministic Hooks:** Runtime auditing and protection through `agent-audit`, `readonly-guard`, `read-size-guard` and `destructive-guard` in the native Rust binary (`native/oathbound-hook`). The binary also provides `plugin-agent-guard` (per-agent guards in the Claude plugin), `plugin-loop-guard` (refuses a fourth identical call with the same result in Claude Code subagents), `codex-subagent-guard` and `codex-agent-audit` (Codex hooks). Command rewriting uses official RTK hooks.

   ![PreToolUse evaluates the tool and allows or blocks execution. Auditing records subagent events.](assets/readme-hooks.svg)

5. **Telemetry, Reports and Prototypes:** Includes `audit-resumo`, cost and difficulty modules (`test/custo`, `test/dificuldade`) and inactive Jev prototypes (`claude/hooks/skill-suggest.js`, `test/jev/revisar-teste.js`) documented in ADRs [docs/adr/0001-sugestao-de-skill-com-jev.md](docs/adr/0001-sugestao-de-skill-com-jev.md), [docs/adr/0002-roteamento-de-subagentes-com-jev.md](docs/adr/0002-roteamento-de-subagentes-com-jev.md) and [docs/adr/0003-jev-revisao-de-testes.md](docs/adr/0003-jev-revisao-de-testes.md).

---

## Installation

Oathbound can be installed as a native plugin or through the Node.js installer.

### 1. Native Plugin

In Claude Code, install from the marketplace with `/plugin install oathbound --marketplace RaphaelVSouza/Oathbound`.

If you already use the marketplace, update it and reload the plugin through the `/plugin` panel. If you use the release package, generate or extract the new version into another directory and point Claude to it.

Invoke the [`oathkeeper`](skills/oathkeeper/SKILL.md) skill in a normal native session (`claude`, `agy`, or `codex`):

| Harness | Invocation |
| --- | --- |
| Claude Code | `/oathbound:oathkeeper` with the plugin or `/oathkeeper` with a standalone install |
| Antigravity CLI | `/oathkeeper` in the interactive prompt |
| Codex CLI or IDE extension | Type `$` and select **Oathkeeper orchestrator** from the Oathbound plugin |

Send the invocation with your task, or send it by itself to activate the workflow for later tasks in the same session. Ask Oathkeeper to stop to end the workflow. The skill uses the current session's permissions and delegates when the host exposes the tools and roles. For Codex delegation, install the role TOMLs separately as described below. Re-invoke the skill after resuming or compacting a session if activation is unclear.

Oathkeeper presents approval plans and final reports in Markdown. Refer to report items by ID, such as `V01` for a validation or `P01` for a pending item. Pending items include a recommended next step when the evidence supports one. For a decision that can move the task forward now, Oathkeeper uses the host's question tool when available or asks in Markdown.

For multi-step work, Oathkeeper tracks milestones with the host's checklist tool when available or uses a short Markdown checklist.

The default cap is four agents started per task across all rounds, including replacements. Following up with an existing agent uses no additional slot. The report includes requested work that remains blocked and what is needed to resume it.

For substantial changes, Oathkeeper anchors reviews to a shared snapshot, verifies findings before fixing them, and rechecks affected findings after the fix. For work spanning phases or a handoff, it records a short checkpoint in the existing plan or in chat.

Ask to commit your changes, for example “commit this”, to trigger [`git-commiter`](skills/git-commiter/SKILL.md). It checks the active worktree and branch before staging, then reviews, validates, and commits the requested changes. If you also request a push, it resolves the destination first.

Start the CLI normally to keep the default agent. During the session, request the desired subagent, for example, `oathbound:scout` in the Claude plugin or `scout` in agy.

In the Claude plugin, the hook applies guards by the `oathbound:<agent>` identifier and records blocks. New logs use mode `0600` on Unix and inherit directory permissions on Windows. Older logs may contain details recorded by previous versions.

Use [create-workflow](skills/create-workflow/SKILL.md) to draft a reusable local recipe with validation gates and a resume point. It does not run the recipe or generate a native workflow.

With Dynamic Workflows enabled in Claude, run `/oathbound:revisao-arquitetura` with the plugin or `/revisao-arquitetura` with a standalone installation. Provide the decision, modules and constraints. The workflow compares contracts, operations and migration. The fourth call checks references and gathers input for an ADR. Approve the decision before requesting implementation or an ADR record. If a perspective is missing, treat the synthesis as partial even when it contains a recommendation. If verification is unavailable, the raw findings are not verified.
Source manifests are separate for each harness: [Claude Code](.claude-plugin/plugin.json), with its [marketplace](.claude-plugin/marketplace.json), and [Antigravity](.antigravity-plugin/plugin.json). To generate independent native packages, specify new directories inside the repository:

```sh
node tools/build-plugin.cjs claude dist/claude
node tools/build-plugin.cjs agy dist/agy
claude plugin validate dist/claude
agy plugin validate dist/agy
```

Create `dist/` before generating packages. The generator requires new destinations. The Claude and agy packages contain the skills and eight specialist agent files. The Codex package contains the skills in `plugins/oathbound/`, and its eight agent TOMLs ship under `setup/agents/`. The Claude package includes per-agent guards and bundles the native hook as `native/bin/oathbound-hook` (`.exe` when the source binary is a `.exe`). Build the hook first with `cargo build --locked --release --manifest-path native/oathbound-hook/Cargo.toml`, or set `OATHBOUND_NATIVE_BIN`. The Claude build fails when no binary is found. Packages from `agy` and `codex` do not bundle it. See [tools/README.md](tools/README.md) for the lookup order.

Releases publish one Claude package per target, `oathbound-claude-<version>-<platform>-<arch>.tar.gz` (`linux-x64`, `win32-x64`, `darwin-arm64`), each with the hook for its own OS. Pick the one that matches your system. `oathbound-agy-<version>.tar.gz` and `oathbound-codex-<version>.tar.gz` carry no binary. Verify downloads with `sha256sum -c SHA256SUMS`.

### Hermes Agent plugin

```bash
mkdir -p .scratch
node tools/build-plugin.cjs hermes .scratch/oathbound-hermes
hermes plugins validate .scratch/oathbound-hermes
```

The build destination must be new. The package has `plugin.yaml`, `__init__.py`, `advisor_nudge.py`, and `skills/` at its root. Copy the generated directory to `plugins/oathbound` under the intended Hermes profile home **only if that destination does not exist**. In that profile, run `hermes plugins enable oathbound`, confirm with `hermes plugins list`, and start a new session. Ask Hermes to load `oathbound:oathkeeper` with `skill_view` to activate the workflow explicitly. Run `hermes plugins disable oathbound` in the same profile to deactivate the plugin without removing files.

This package does not install specialist agents or the native hook guards, and is not managed by the Oathbound global installer or upgrader.

The Hermes package also ships the exclusive `oathbound:advisor` skill. It is experimental: it asks a `delegate_task` subagent on a delegation option stronger than the executor for a short second opinion, at most twice per task, and that option sets the provider, model, and reasoning effort. Configure those options in the `model_map` backend of the `advanced-delegation` plugin ([ADR-0027](docs/adr/0027-hermes-advisor-through-delegation-options.md)). Each brief carries the goal, the literal failure evidence (at most 40 lines), and the proposed hypothesis, and tells the subagent to answer only from the brief. The subagent inherits the session tools, so advice-only behavior is an instruction, not an enforced limit.

An experimental `transform_tool_result` hook appends a reminder to use the Advisor after two test, build, or lint failures separated by edits, at most twice per conversation. It never delegates or blocks. Turn it off in a profile with `plugins.entries.oathbound.settings.advisor_nudge: false` ([ADR-0028](docs/adr/0028-hermes-advisor-reminder-hook.md)).

### 2. Local Plugin for Codex CLI

Create `dist/` and use a new destination. Install manually through the local marketplace.
The plugin packages `skills/` only because the plugin specification omits custom agents and profiles, and the Codex tarball omits the native hook binary ([ADR-0009](docs/adr/0009-per-platform-native-hook-packaging.md)).

```sh
node tools/build-plugin.cjs codex dist/codex
codex plugin marketplace add ./dist/codex
codex plugin add oathbound@oathbound-local
codex plugin list --marketplace oathbound-local --json
```

To install the agents in the project, run `node tools/install.ts --runner codex --project .`.
Prompts live in `codex/agents/`, in each TOML's `developer_instructions` field. Agents specify the evidence, validation and gaps expected for each role.
Use `--global` instead of `--project .` to install them in `~/.codex/agents/`.
If you use a custom `CODEX_HOME`, copy the TOMLs into that directory's `agents/` folder.
GitHub Release installations include TOMLs in `setup/agents/`; copy them into `.codex/agents/`, preserving existing files.

To enable optional hooks, place your platform's native binary on PATH as `oathbound-hook`.
Copy `setup/hooks.json` into `.codex/hooks.json` or append its entries to the existing file.
Review and trust definitions with `/hooks`. The Bash guard applies to the entire session.
Run authorized actions blocked by the guard in an external terminal.
[Codex plugin ADR](docs/adr/0005-plugin-codex.md)

### 3. Project and Environment Installer (`install.ts`)

When migrating old manifests, the installer preserves divergent files and displays the diff for review. Automatic cleanup requires a source record in the current manifest.

For local agents preserved from older installations, review the installer diff and apply hook path boundaries.

Manage plugin skills through Claude Code's `/plugin` command. Use `--no-dedupe-skills` to retain local copies during installation.
To manage installation and updates in global environments or specific project directories, run:

```sh
node tools/install.ts [options]
```

**Supported options:**
- `--global`: Installs agents and skills in `~/.claude/` and `~/.gemini/config/`. The manifest and scripts used by Claude agent guards live in `~/.oathbound/`.
- `--project <dir>`: Installs into a specific directory, generating `.claude/`, `.agents/`, `.oathbound/manifest.json`, `.agents/skills.json` and `_disabled/`.
- `--runner all|claude|agy|codex`: Selects the runner. `all` includes Claude Code and Antigravity CLI. With `--global`, the `codex` runner installs agents, the profile, `oathbound-hook` under `~/.codex/hooks/` and merges `~/.codex/hooks.json`.
- `--upgrade`: Updates an existing installation, displaying the change diff.
- `--audit-docs`: Installs documentation audit configuration (projects only).
- `--no-dedupe-skills`: Disables automatic skill deduplication.
- `--prune`: With `--global`, runs `prune-old-versions.cjs --apply` after installing.

The installer validates SHA-256 manifests (`.oathbound/manifest.json`), preserves local changes and disables duplicate skills without symlinks (through markers and mapping in `_disabled` / `skills.json`).

The global installer preserves existing instructions, configuration, non-Oathbound hooks and skills; on `--upgrade`, it migrates legacy Oathbound `.js` hook entries in `~/.claude/settings.json` and `~/.codex/hooks.json` to the native `oathbound-hook` binary. If a previous version registered global Oathbound rules, review those records before removing them manually.

Use official `rtk hook claude`, `rtk hook codex` and `rtk hook antigravity` hooks in `PreToolUse`. Antigravity project upgrades migrate the legacy Oathbound entry. In PowerShell without an `ls` executable on PATH, preserve the alias by adding `ls` to `[hooks].exclude_commands` in RTK configuration.

### Adaptive Model Routing

Oathkeeper chooses the role by responsibility and model/effort by each subtask's
complexity: routine, standard or complex. The same scribe can handle mechanical
release notes on a lighter model or architecture work on a stronger one.
Runner support, project pins and approved budgets constrain selection. Defaults
remain fallbacks; requested settings are reported separately from observed ones.
One evidence-backed escalation is allowed per subtask. Missing access and
repeated tool errors require diagnosis, not stronger models.

See [routing policy, provider preferences and validation](docs/adaptive-model-routing.md).
Antigravity named models require invocation support; `agy models` only confirms
session availability. Unsupported settings retain permitted defaults or become
pending work. This policy does not guarantee model compliance or cost savings.

### 4. Updating Global Installations

From the updated repository root, run one command. It rebuilds the native hook, builds and reinstalls the Claude, agy and Codex plugins, upgrades global configs and hooks, and prunes old versions:

```sh
node tools/upgrade-global.ts --build-hook
```

Options: `--runner claude|agy|codex|all` limits the CLIs, `--no-prune` keeps old versions, and `--home <dir>` targets another home directory. Omit `--build-hook` to reuse an existing hook binary.

To upgrade only configs and hooks, without rebuilding plugins, run `node tools/install.ts --global --runner all --upgrade`.

Open a native session and invoke the Oathkeeper skill using the table above. Oathkeeper agents and the Codex startup profile are no longer distributed. The installer does not remove local files or shell shortcuts from earlier releases.

After verifying the skill and incorporating any customizations, archive obsolete files outside the active agent and profile directories:

- Claude Code: `oathkeeper.md` in project or user `.claude/agents/`. Remove any custom `agent` pin to Oathkeeper in your Claude settings.
- Antigravity CLI: `.agents/agents/oathkeeper.md` in the project or `~/.gemini/config/agents/oathkeeper.md` for a global install.
- Codex CLI: `oathkeeper.config.toml` under your effective `CODEX_HOME` (default `~/.codex/`).
- Shell shortcuts: remove or update any wrappers that still launch the old agent or profile. Start the native CLI and invoke the skill instead.

---

## Validation and Quality

To run the unit tests with the same command as CI (native Node.js 24+ features):
```sh
node --test "test/*.test.ts" "test/*.test.cjs" "test/*/*.test.js"
```

To run the documentation auditor (link integrity, anchors and portability):
```sh
node tools/audit-docs.ts
node tools/audit-docs.ts --staged
```

See also the reference documents:
- [Official references by harness](docs/README.md)
- [Contributing](CONTRIBUTING.md)
- [Package Instructions](AGENTS.md)
- [Changelog](CHANGELOG.md)
- [Tools Guide](tools/README.md)
- [License](LICENSE)
