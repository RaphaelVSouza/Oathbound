---
status: Proposed
date: 2026-12-30
decision-makers: [Raphael Vieira]
---

# 0039 - Measure OpenCode usage by root session using local records

## Context and Problem Statement

Role and model totals combine unrelated tasks, so they cannot establish a before/after benchmark for one task. OpenCode persists session ancestry, token usage and some skill activity. Permission requests and replies are transient events.

## Considered Options

- Keep database-only reporting. This is enough for task token totals, but a refused tool call cannot stand in for an approval request or reply.
- Capture all benchmark signals in a new stream or database. This could enforce a single observation window but would duplicate durable data and require retention and migration rules.
- Use the existing read-only report for durable data and the existing rotating agent log for opt-in approval events.

## Decision Outcome

Extend the usage report to group each root and its descendants. Keep existing role and model totals. Separate assistant and compaction steps, and report raw token categories and observed skill signals. Opt-in approval capture writes only the event and session IDs, timestamp, event kind and reply enum. The report correlates these records to the same session tree.

### Consequences

- **Good:** Benchmarking requires no new datastore, provider access or transcript export.
- **Bad:** Retained log coverage is incomplete if capture started late, missed events, or rotated. Approval counts are observations within that coverage.
- **Neutral:** One root is the measurement unit. A root reused for multiple tasks needs a fresh session for each benchmark run. Skill records cannot always distinguish user intent from model choice.

### Confirmation

The fixture checks nested attribution, separate raw token categories, skill signals, request and reply deduplication across a rotated log, and metadata-only event capture. A live before/after benchmark is separate from the fixture.

## References

- [Usage report](../../tools/README.md#token-usage-usage-reportcjs)
- [OpenCode agent log](../opencode/README.md#agent-log)
