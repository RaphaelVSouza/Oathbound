# Official References by Harness

Official documentation indexes for supported harnesses. Links point to vendor sources; consult them for current information.

- [Claude Code](claude/README.md)
- [Antigravity CLI](antigravity/README.md)
- [Codex CLI and OpenAI Skills](codex/README.md)
- [OpenCode plugin usage](opencode/README.md)

Earlier decisions and experiments:
- [ADR-0001 — Per-prompt skill suggestions with Jev (experiment closed)](adr/0001-skill-suggestion-with-jev.md)
- [ADR-0002 — Subagent routing with Jev (experiment closed)](adr/0002-subagent-routing-with-jev.md)
- [ADR-0003 — Jev in test change reviews (prototype removed)](adr/0003-jev-test-review.md)
- [ADR-0004 — Native Rust hooks for the hot path (Phase 0 and 1 completed)](adr/0004-native-hooks.md)
- [ADR-0005 — Local plugin for Codex CLI (accepted)](adr/0005-codex-plugin.md)
- [ADR-0006 — Optional per-CLI skill overrides via `SKILL.<runner>.md` (Accepted)](adr/0006-per-cli-skill-overrides.md)
- [ADR-0007 — Route subagent models by task complexity (Proposed)](adr/0007-route-subagent-models-by-task-complexity.md)

Package policies and architecture:
- [Adaptive subagent model routing](adaptive-model-routing.md)
- [ADR-0008: Layered portability and harness-exclusive skills](adr/0008-portable-and-harness-exclusive-skills.md)
- [ADR-0009: Per-platform packaging of the native hook binary (Accepted)](adr/0009-per-platform-native-hook-packaging.md)
- [ADR-0010: Standardize subagent output contracts](adr/0010-standardize-subagent-output-contracts.md)
- [ADR-0012 — Share common rules across separate CLI configurations (Proposed)](adr/0012-share-cross-cli-rules.md)
- [ADR-0013 — Scope the Codex destructive guard to subagents (Accepted)](adr/0013-scope-codex-destructive-guard.md)
- [ADR-0014 — Plugin configuration and packaging (Proposed)](adr/0014-plugin-configuration-and-packaging.md)
- [ADR-0015 — Context and completion hooks (Proposed)](adr/0015-context-and-completion-hooks.md)
- [ADR-0016 — Security and audit hooks (Proposed)](adr/0016-security-and-audit-hooks.md)
- [ADR-0017 — Agent, skill and output-style surfaces (Proposed)](adr/0017-agent-skill-and-output-style-surfaces.md)
- [ADR-0018 — Experimental surfaces and team governance (Proposed)](adr/0018-experimental-surfaces-and-team-governance.md)
- [ADR-0020 — Use host-specific strategies to build plugin packages (Accepted)](adr/0020-host-package-strategies.md)
- [ADR-0021 — Delegate independent acceptance verification to Witness (Accepted)](adr/0021-independent-acceptance-verification.md)
- [ADR-0022 — Customizable skill filtering and host-native preference (Accepted)](adr/0022-customizable-skill-filtering-and-host-redundancy.md)
- [ADR-0023 — Keep dependent work in the main session (Proposed)](adr/0023-prefer-main-session-for-dependent-work.md)
- [ADR-0024 — Use Oathkeeper as a native-session skill (Accepted)](adr/0024-use-oathkeeper-as-native-session-skill.md)
- [ADR-0025 — Preserve Architecture Review Coverage in Workflow Results (Accepted)](adr/0025-preserve-architecture-review-coverage.md)
- [ADR-0026 — Ship Hermes skills as a native plugin (Superseded by ADR-0035)](adr/0026-hermes-native-skill-plugin.md)
- [ADR-0027 — Route the Hermes Advisor through delegation options (Superseded by ADR-0035)](adr/0027-hermes-advisor-through-delegation-options.md)
- [ADR-0028 — Remind the Hermes executor about the Advisor after repeated failures (Superseded by ADR-0035)](adr/0028-hermes-advisor-reminder-hook.md)
- [ADR-0029 — Ship Oathbound to OpenCode as a self-contained local plugin (Proposed)](adr/0029-opencode-plugin-port.md)
- [ADR-0030 — Read web pages in OpenCode through the plugin's own read-only tool (Proposed)](adr/0030-opencode-read-only-page-tool.md)
- [ADR-0031 — Watch OpenCode subagents for loops and stalls from inside the plugin (Proposed)](adr/0031-opencode-subagent-monitor.md)
- [ADR-0032 — Ask OpenCode subagents to hand off instead of stopping them at a context limit (Proposed; shipped as experimental)](adr/0032-opencode-subagent-context-rules.md)
- [ADR-0033 — Refuse repeated subagent calls in Claude Code with a native hook (Accepted)](adr/0033-claude-code-subagent-loop-guard.md)
- [ADR-0034 - Rename the remaining Portuguese names to English without aliases (Accepted)](adr/0034-english-names-without-aliases.md)
- [ADR-0035 - Remove Hermes Agent support (Accepted)](adr/0035-remove-hermes-support.md)
- [ADR-0036 - Ship an Oathbound triage panel in the OpenCode plugin (Proposed)](adr/0036-opencode-desktop-panel.md)
- [ADR-0037 - Store Desktop agent model preferences on the local OpenCode server (Proposed)](adr/0037-opencode-agent-model-settings.md)
- [ADR-0038 - Read provider quota from an optional OpenCode companion (Proposed)](adr/0038-opencode-desktop-provider-quota.md)
- [ADR-0039 - Measure OpenCode usage by root session using local records (Proposed)](adr/0039-opencode-task-usage.md)
- [ADR-0040 - Apply consistent guard and receipt rules to OpenCode roles (Proposed)](adr/0040-opencode-guard-and-receipts.md)

## Research

- [Research on agent architecture and optimization](research/README.md)

## Reusable Prompts

- [Generic prompt: create a harness-native skill from a spec](prompts/create-skill-from-spec.md)
- [Target spec: `agents-md-builder`](prompts/agents-md-builder-spec.md)

Links reviewed: 2026-12-04.
