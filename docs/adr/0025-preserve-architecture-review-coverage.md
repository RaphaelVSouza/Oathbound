---
status: Accepted
date: 2026-12-04
decision-makers: [Oathbound Maintainers]
---

# 0025 - Preserve Architecture Review Coverage in Workflow Results

## Context and Problem Statement

The opt-in Claude architecture workflow runs three independent analyses and an evidence synthesis. If one analysis returns no result, a successful synthesis can currently hide the missing perspective from the caller.

## Considered Options

- Keep coverage entirely in the synthesis prompt.
- Stop on any missing perspective.
- Preserve useful synthesis and report missing perspectives deterministically.

## Decision Outcome

Choose deterministic coverage reporting. Keep the existing complete result and the all-missing early return. When only some perspectives return a result and synthesis succeeds, return `status: 'Partial analysis'`, `missing`, and `report`. If synthesis is unavailable, preserve `status: 'Verification unavailable'` and `findings`; also include `missing` for incomplete coverage. No additional agents, tools, or automatic retries. Partial evidence is not an approved decision.

## Consequences

The caller can distinguish missing input from missing verification without losing available evidence. Partial results have a distinct output shape; callers must not treat them as completed design reviews.

## Confirmation

The offline architecture-review tests exercise complete, partial and absent inputs without launching agents. A live opt-in smoke check is separate and requires authorization.
