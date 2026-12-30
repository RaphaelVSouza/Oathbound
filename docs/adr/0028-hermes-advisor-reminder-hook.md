---
status: Superseded by ADR-0035
date: 2026-12-05
decision-makers: [Raphael Vieira]
---

# 0028 - Remind the Hermes executor about the Advisor after repeated failures

## Context and Problem Statement

The `advisor` skill ([ADR-0027](0027-hermes-advisor-through-delegation-options.md)) depends on the executor noticing its triggers, and strong executors tend to skip consultation. A Hermes plugin hook cannot call `delegate_task`, since only the model calls tools, but `transform_tool_result` runs on every tool call and may replace the result that enters the context.

## Decision Drivers

- Reduce missed consultations at a verification impasse without forcing delegation or blocking work.
- Keep cost bounded: no model calls, few reminders, no reminder for re-running an unchanged failing check.
- Let the user turn it off per profile.

## Considered Options

- Append a reminder through `transform_tool_result` after repeated verification failures.
- Inject context through `pre_llm_call`, which runs once per user turn and misses failures inside the tool loop.
- Hold the turn open through `pre_verify`, which acts as a completion gate, a role kept for independent verification ([ADR-0021](0021-independent-acceptance-verification.md)).

## Decision Outcome

Proposed option: **a `transform_tool_result` reminder**. The hook tracks foreground `terminal` calls whose command segment starts with a known test, build, lint, or type-check command, plus `write_file` and `patch` edits. A failure counts when it is the first one or an edit happened since the previous failure; a success resets the streak. At two counted failures it appends this exact text, with `{count}` replaced by the failure count:

```text
[oathbound] {count} verification failures in a row after edits. If you face an architectural or root-cause impasse, consider loading the oathbound:advisor skill before more edits. This is a hint, not an instruction to delegate. Ignore it if you are a subagent running a delegated task.
```

The prefix stays `[oathbound]`: tool results are untrusted content, so the reminder must not imitate a system message. It fires at most twice per conversation, keyed by `conversation_id` (falling back to `session_id`). It keeps no prompt or output, only counters in a bounded in-memory map. The `advisor_nudge` plugin setting, default `true`, disables it.

### Consequences

- **Good:** the reminder reaches the executor inside the tool loop at no model cost.
- **Bad:** detection is heuristic: edits made through shell commands and unlisted check commands are missed, and non-check commands that match are counted — _mitigation:_ the reminder is a hint, capped per conversation.
- **Bad:** hook arguments do not identify subagents (children run in threads of the same process, so environment variables do not help) — _mitigation:_ the reminder tells subagents to ignore it.
- **Neutral:** counters live in the Hermes process, keyed by conversation, which lasts the whole interactive session; tool commands run in subprocesses and do not reset them. A Hermes restart resets them, which only delays a reminder.

### Confirmation

Python unit tests cover detection, streak, reset, caps, isolation, configuration, and concurrency through `test/hermes-advisor-nudge.test.cjs`. `test/hermes/runtime_dispatch.py` loads the built package with the Hermes plugin manager and checks the reminder through the runtime's `transform_tool_result` dispatch with the setting on and off. Adoption follows the ADR-0027 comparison.
