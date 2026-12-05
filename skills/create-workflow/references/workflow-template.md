# <Workflow title>

## Purpose and repeatable unit
What recurs, what one unit produces, and when to use a one-off plan instead.

## Inputs, scope and invariants
Required snapshot and inputs; allowed paths and operations; shared dependencies; invariants; owner; approvals required before execution. Mark missing inputs as pending.

## Ordered steps and gates
For each step: input, action, output, exact verification command or observable check, expected result, and the failure action. Do not advance a unit whose gate fails. Distinguish mechanical checks from decisions that require judgment or approval.

## Checkpoint, resume and rollback
Record unit, snapshot, last verified gate, evidence, blocker and next authorized action. On resume, recheck gates affected by changes since the checkpoint. Describe how to revert only the approved unit without undoing unrelated work.

## Completion
Required final checks and expected results; count completed and blocked units. Do not report partial completion as success.
