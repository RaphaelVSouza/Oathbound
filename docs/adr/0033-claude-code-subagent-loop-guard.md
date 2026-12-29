---
status: Proposed
date: 2026-12-29
decision-makers: [Raphael Vieira]
---

# 0033 - Refuse repeated subagent calls in Claude Code with a native hook

## Context and Problem Statement

A Claude Code subagent can repeat the same call with the same result and spend quota until it gives up. The OpenCode plugin already refuses this ([ADR-0031](0031-opencode-subagent-monitor.md)). Claude Code hooks are separate processes ([ADR-0004](0004-hooks-nativos.md)), so any memory between calls has to live on disk.

## Decision Drivers

- Make no model call.
- Never block a call because the guard itself failed.
- Store no commands, inputs or output.
- Keep the added delay small next to a model turn.

## Considered Options

| Option | Outcome |
| --- | --- |
| A native `plugin-loop-guard` subcommand with one small history file per subagent | Chosen. |
| Reuse `agent-audit.jsonl` as the history | Rejected. It holds no inputs or results and is shared and rotated. |
| A long-running process that holds the history | Rejected. It adds a lifecycle to manage for little gain. |
| Rely on the orchestrator to notice | Rejected. It does not see the subagent's calls while they run. |

## Decision Outcome

We will run `oathbound-hook plugin-loop-guard` on `PreToolUse`, `PostToolUse`, `PostToolUseFailure` and `SubagentStop` in the Claude Code plugin.

- After three identical outcomes in a row, the fourth identical call is refused. It applies to `oathbound:*` subagents only.
- A call is the tool name and input, without the `description` of shell commands. An outcome is the result or error, with durations and timestamps masked.
- The history is one file per session and subagent in `${CLAUDE_PLUGIN_DATA}/loop-history`, holding two hashes and a count.
- `SubagentStop` deletes the file and removes files left unchanged for 24 hours.
- Unreadable input or history, or a missing data folder, allows the call. The existing guards are unchanged.
- There is no option to turn it off or tune it.

### Consequences

- **Good:** a stuck subagent is stopped at the call, at no model cost.
- **Bad:** the hook starts one process after every tool call, and before every call, including the main agent's. On Windows the local benchmark measured tens of milliseconds per process, above the ADR-0004 target of 15 ms (p95), which the existing hooks also missed on the same machine. We accept this delay.
- **Bad:** alternating loops and repeats whose result changes are not caught.
- **Bad:** repeating a status check with an unchanged result is refused.
- **Bad:** parallel identical calls can all pass before the first result is recorded.
- **Neutral:** calls refused by another hook or by permissions produce no result, so they are not counted.

### Confirmation

Rust tests in `native/oathbound-hook/src/guards/loop_guard.rs`, `test/hooks/native-parity.test.js` and `test/build-plugin.test.cjs`; latency with `tools/bench-hooks.cjs`.

## References

- [ADR-0004](0004-hooks-nativos.md)
- [ADR-0031](0031-opencode-subagent-monitor.md)
- [Claude Code hooks](https://code.claude.com/docs/en/hooks)
