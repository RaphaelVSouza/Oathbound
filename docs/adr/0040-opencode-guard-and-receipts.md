---
status: Proposed
date: 2026-12-30
decision-makers: [Raphael Vieira]
---

# 0040 - Apply consistent guard and receipt rules to OpenCode roles

## Context and Problem Statement

The OpenCode policy in [ADR-0029](0029-opencode-plugin-port.md) lets editing roles use the shell when the native guard cannot check it. The JavaScript file guard also applies different credential checks to different roles. OpenCode is missing from receipt contract synchronization, and its short instructions can leave failed or skipped outcomes unreported.

## Considered Options

- Keep role-specific fallback rules. Editing roles can continue running commands during a guard outage, but the same command receives different enforcement.
- Disable all file tools and the shell during a native guard outage. This makes routine file access depend on a binary even when the JavaScript file guard and OpenCode permissions are available.
- Refuse unchecked shell calls for every role, apply the existing file checks consistently, and synchronize OpenCode's receipt instructions with a host-specific outcomes rule.

## Decision Outcome

Use the third option. Accept a blank successful native response and keep explicit denials. Treat malformed output as unchecked. Refuse unchecked shell calls; when the file guard is active, ordinary reads may still run with a warning if the native guard is unavailable. Refuse file access if the JavaScript guard itself cannot be installed.

For ordinary local paths and paths in an explicitly opened UNC project, apply the existing credential matcher to explicit `read` and `grep` targets and filter `grep` results for every role. Refuse `glob` at or under `.git`; results may include names. Anchor relative file paths to the opened folder so the check and tool use the same base. Refuse calls or withhold matches whose real location cannot be checked. Preserve the tighter scholar and breaker rules and OpenCode's own permission checks.

Keep `STATUS` separate from `ACCEPTANCE` and `RESULT`. A failed outcome stays unresolved; a skipped one stays unverified. The OpenCode short receipt gate is checked by the same renderer as the other profiles.

### Consequences

- **Good:** Guard outages and failed checks produce consistent reports across OpenCode roles.
- **Bad:** During a guard outage, shell-dependent work must report a blocker. File tools cannot use home or machine-address shortcuts, or UNC paths outside the opened folder.
- **Neutral:** The file policy is path-based; it does not scan content or sandbox shell, MCP, or the skill registry. Hard links and file changes after the check are outside this policy.

### Confirmation

- Shell-enabled roles refuse unchecked `shell` and `bash` calls in adapter fixtures covering missing binaries, timeout, nonzero exit and malformed output. Healthy checks and explicit denials keep their behavior.
- Synthetic file fixtures check ordinary paths, credential paths, link targets, search results, confined roles, and refusal when the file guard cannot install. Generated permission rules remain deny-only.
- Receipt rendering detects OpenCode drift and leaves other profiles on the shared contract. The OpenCode package includes the synchronized instructions.
