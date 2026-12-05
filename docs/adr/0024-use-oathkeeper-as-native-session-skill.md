---
status: Accepted
date: 2026-12-04
decision-makers: [Oathbound Maintainers]
---

# 0024 - Use Oathkeeper as a native-session skill

## Context and Problem Statement

The custom Claude Code and Antigravity main agents define tool lists that can omit capabilities available in a native session. The Codex startup profile does not define a tool allowlist, but duplicates the instructions already available as a skill. Maintaining multiple startup paths makes the available features depend on which entry point the user chooses.

## Considered Options

- Keep custom entry points and maintain tool parity for every runner. This keeps startup activation but depends on each host's custom-agent tool registry and mode support.
- Prefer the native-session skill but keep custom launchers indefinitely. This eases migration but retains the original limitations and duplicate policy surfaces.
- Ship a single explicit skill entry point with compact shared instructions and runner guidance read on demand.

## Decision Outcome

Distribute Oathkeeper only as an explicitly invoked skill in the current native session, with runner-specific references. Stop shipping the custom main agents, the Codex startup profile, and the shell-alias setup that depended on them. New installs do not create them; upgrades do not modify or remove legacy local copies. Users can archive obsolete local files after preserving customizations.

Keep the eight specialists, their receipts and guards, and the existing approval and review rules. Oathkeeper uses the tools and permissions the host actually exposes. The skill's instruction to use Oathbound specialists for its delegations does not replicate the removed Claude main-agent allowlist. Anyone relying on that allowlist needs a separate host-enforced policy before migrating.

### Consequences

- **Good:** The workflow uses the native session without replacing its main agent, and the startup skill holds less policy text.
- **Bad:** Activation requires an explicit invocation and may need to be repeated after resuming or compacting. Old aliases that launch a custom agent or profile must be updated manually.
- **Neutral:** Subagent protections and governance remain as specified by ADR-0021 and ADR-0023. No runtime performance claim is made.

### Confirmation

Check core parity and explicit activation with `node --test test/agents/model-routing.test.js`. Check that packages and fresh installs omit retired entry points and that upgrades preserve local files with `node --test test/build-plugin.test.cjs test/install.test.ts`. These tests check distribution and policy, not live tool exposure or retention after compaction.

## References

- [Independent acceptance verification](0021-independent-acceptance-verification.md)
- [Keep dependent work in the main session](0023-prefer-main-session-for-dependent-work.md)
