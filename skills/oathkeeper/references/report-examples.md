# Oathkeeper checkpoint and final report examples

These examples use fictional repositories and outcomes. Adapt them to the facts from the current task.

## Checkpoint before a handoff

A checkpoint is a working note, not a final report or a new receipt format. For complex work, keep it in the approved writable plan or spec, or in chat. The main session updates it at meaningful transitions. Subagents return their usual receipts; point the next reviewer to the relevant evidence rather than forwarding the entire conversation.

Example: implementation is complete and independent verification is next.

- **Approved scope and decision:** Trim trailing whitespace from unquoted values in `src/parser.js`; preserve whitespace inside quotes. No public API change.
- **Snapshot:** Base `71ac4f0`, reviewed head `9bf27d1`. Inspect `git diff 71ac4f0..9bf27d1 -- src/parser.js test/parser.test.js` for the exact change.
- **Completed work and evidence:** `smith` changed `src/parser.js` and `test/parser.test.js`. Its receipt reports that `node --test test/parser.test.js` passed at `9bf27d1`. The two whitespace assertions in `test/parser.test.js` show why the patch is ready for independent verification, not why acceptance is already complete.
- **Active agents and write ownership:** No active agents. `smith` finished its bounded edit and no longer owns either path. The main session owns integration and any next edits. One slot remains in the approved delegation budget.
- **Blocker and next authorized action:** C1 (trim unquoted values) and C2 (preserve quoted whitespace) still need independent verification. Give `witness` the snapshot, C1/C2, and the allowed test command. If `witness` is unavailable, report the missing independent check in `PENDING` rather than treating the implementer's result as independent.

On resume, reconcile agent status and compare the current diff with the recorded snapshot, including relevant uncommitted changes. If a new edit only changes the unquoted-value branch, recheck C1; retain any existing C2 verdict only after confirming its code and evidence are unaffected. If no independent verdict exists yet, run both criteria against the current snapshot. Update the checkpoint with the observed results and continue the first unfinished authorized step.

## Session handoff

- **Goal:** Trim unquoted values in the config parser. **Snapshot:** 2026-01-15 14:00 UTC, branch `fix/trim`, HEAD `9bf27d1`, dirty: `test/parser.test.js`.
- **Decisions:** Quoted whitespace stays, per the user. **Done:** parser change; `node --test test/parser.test.js` passed.
- **Remaining and open:** independent check of C1 and C2; no open questions. **Failed:** global `trim()` broke quoted values.
- **Approvals:** local edits only; no commit or push. **Load:** `oathkeeper`. **Next:** run `witness` on the snapshot.

The remaining examples show final reports. For hosts that count all children against one cap, use the single count shown. For OpenCode, list the separate counts under `AGENTS`, for example: `Optional children: 1 of 4; required children: 0; follow-up attempts: 0 of 2`.

## Completed work

**RESULT**

Fixed whitespace handling in the configuration parser and verified the regression test.

**AGENTS** none (main session only)

**VALIDATIONS**

- **V01** **PASS** `node --test test/parser.test.js` — All 12 tests passed, including the whitespace case.

**ENVIRONMENT** `config-parser` on `main`, 0 ahead and 0 behind `origin/main`, dirty, Node.js 24.

**PENDING** none

## Open decision

**RESULT**

Reviewed the export format and confirmed that two existing consumers require CSV. The export format decision remains open.

**AGENTS** 1 of 4

- **A01** `scout` — Identified two CSV consumers and verified their expected headers. **Routing result** Model and effort `unverified`, fallback `none`.

**VALIDATIONS**

- **V01** **PASS** `node --test test/export.test.js` — The current exporter matches both consumer fixtures.

**ENVIRONMENT** `export-service` on `main`, 0 ahead and 0 behind `origin/main`, clean, Node.js 24.

**PENDING**

- **P01** **decision** — Should JSON be an opt-in format or replace CSV as the default? **Recommendation** Make JSON opt-in so both existing consumers can keep using the current default.

## Partial validation

**RESULT**

Updated the settings form. Unit tests passed, and the requested browser check remains blocked.

**AGENTS** none (main session only)

**VALIDATIONS**

- **V01** **PASS** `node --test test/settings.test.js` — All 8 tests passed.
- **V02** **SKIP** Browser sign-in and settings save — The session lacks access to the staging test account.

**ENVIRONMENT** `settings-ui` on `main`, 0 ahead and 0 behind `origin/main`, dirty, Node.js 24.

**PENDING**

- **P01** **blocked** — The requested browser check can resume once staging test-account access is available through the approved sign-in flow. **Recommendation** Verify that settings persist after reloading, since the unit tests cover form behavior only.
