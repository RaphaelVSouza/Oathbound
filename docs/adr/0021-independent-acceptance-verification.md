---
status: Accepted
date: 2026-11-29
decision-makers: [Raphael Vieira, Oathbound Maintainers]
---

# 0021 - Delegate Independent Acceptance Verification to Witness

## Context and Problem Statement

`smith` implements changes and reports its own acceptance checks. `assayer` reviews the diff and `breaker` tests browser journeys. Some changes need an independent check of the final snapshot against criteria agreed with the parent session.

## Considered Options

- Keep acceptance verification in the parent for every task.
- Add a verification mode to `assayer` and extend its tools and receipt.
- Add a dedicated `witness` role with a separate acceptance receipt.

## Decision Outcome

Add `witness` for independent acceptance verification across Claude Code, Codex, and Antigravity. `oathkeeper` uses it when explicitly requested, required by project rules, or when a high-risk change warrants independent execution of the agreed checks. It counts toward the existing delegation cap. The parent owns remediation, integration checks and the final verdict.

### Verification contract

- Input is the final revision or diff, numbered criteria, and the allowed checks or boundaries needed to select them. The same agent must not have implemented that work. Check that the snapshot still matches before trusting results.
- Run focused local checks and inspect the evidence. Preserve repository source, tests, fixtures, and configuration. Checks may produce ordinary test artifacts within the authorized scope. Report missing prerequisites and avoid bypassing permissions or using checks with unauthorized side effects.
- Use the common plain-text envelope. In `ACCEPTANCE`, give one `PASS`, `FAIL`, or `SKIP` per supplied criterion with the check and observed evidence or reason. Use `ACCEPTANCE: none` for missing criteria. `DONE` means every criterion was checked, including observed failures. `PARTIAL` means a mix of checked and skipped criteria. `BLOCKED` means no criteria could be checked.
- The parent surfaces `FAIL` and `SKIP` in the final report. Any relevant snapshot change invalidates the earlier verification for the affected criteria. Reuse `witness` for a focused rerun within the delegation budget when possible.

### Consequences

- Independent verification produces evidence per criterion and keeps the existing review roles focused on their own scopes.
- An extra agent and repeated checks cost time and quota. Use the role when independence is requested or warranted by risk.
- Shell and tool controls remain harness-specific. A role's instructions define its authorized scope. The actual agent runs under host permissions and the package's applicable guards.

### Confirmation

- Offline tests cover receipt verdicts, routing parity, and packaging and installation across the three harnesses.
- Live smoke acceptance uses a disposable workspace to verify a passing check, a failing check, and a missing prerequisite. Confirm the child receives the scoped snapshot and the parent reports failures and gaps from the returned receipt.

## References

- [Standardize subagent output contracts](0010-standardize-subagent-output-contracts.md)
- [Adaptive model routing](0007-route-subagent-models-by-task-complexity.md)
