---
status: Proposed
date: 2026-12-29
decision-makers: [Raphael Vieira]
---

# 0031 - Watch OpenCode subagents for loops and stalls from inside the plugin

## Context and Problem Statement

A subagent in the OpenCode plugin ([ADR-0029](0029-opencode-plugin-port.md)) can repeat the same call, hang on a tool or go quiet, and the parent session is not told. How should Oathbound notice this without spending model quota or destroying work?

## Decision Drivers

- Make no model call while all is well.
- Do not destroy work in progress.
- Keep a failure of the monitor from costing the rest of the plugin.

## Considered Options

| Option | Outcome |
| --- | --- |
| A monitor in the plugin, driven by tool hooks, server events and a timer | Chosen. |
| Polling by the orchestrator, or a scheduled model run | Rejected. It spends quota even when nothing is wrong. |
| Kill stuck agents automatically | Rejected. A wrong guess can destroy work. |

## Decision Outcome

We will watch the `oathbound-*` sessions of the open location. The monitor is on by default.

- A call that already had three identical outcomes in a row (same tool, input and result) is refused the fourth time. Results are compared with elapsed and clock times masked; other varying output (random ids, temp paths) still hides a loop. The monitor stops nothing else.
- A long call or no activity alerts the parent session once per incident. Long background commands are reported together, at most three alerts per session. A rate-limit wait announced by OpenCode does not count as inactivity. The user or the parent decides what to do.
- A call repeated after the monitor refused it, or refused by other checks more than the same number of times, alerts the parent once. Calls refused before the monitor runs are read from server events.
- A session waiting for a permission or a form is skipped.
- The plugin option `monitor` tunes the thresholds or turns it off.
- A local log records alerts and refusals, without prompts, paths or message content.

### Consequences

- **Good:** detection costs no model call.
- **Bad:** an alert to an idle parent is expected to wake it, which costs one turn.
- **Bad:** alternating loops (A, B, A, B) and repeats whose result changes are not caught.
- **Bad:** legitimately repeating a call with an unchanged result, such as checking a status, is also refused. _Mitigation:_ raise `monitor.repeats`.
- **Bad:** the thresholds are our judgement, and a slow but healthy call can raise an alert.

### Confirmation

`test/opencode-monitor.test.cjs` covers the monitor.

## References

- [ADR-0029](0029-opencode-plugin-port.md)
- [Usage](../opencode/README.md#subagent-monitor)
