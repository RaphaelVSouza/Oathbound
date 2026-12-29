---
name: chaos-engineering
description: >-
  Attack an already implemented change with adversarial tests to find where it
  breaks: hostile inputs, failing dependencies, races, unexpected state.
  Explicit user invocation only.
disable-model-invocation: true
---

# Chaos Engineering

Try to prove that a finished change fails. An attack the code withstands is also a result: the goal is to map where it holds and where it gives way, not to produce bugs.

## Limits

- Local only: never send requests to staging, production or third-party services. Simulate hostility with mocks, fakes and fixtures, using synthetic data only.
- Production code is read-only, even if asked to fix a finding mid-run. Write only tests, mocks and fixtures; the fix is a separate task.
- Leave tests uncommitted.

## 1. Target and baseline

Take the surface from the diff the user names, or the current change against its base. If neither resolves, ask. Read its spec or acceptance criteria when they exist: each promise can be attacked by negation.

Run the existing tests covering the touched files first. A red baseline, no runnable tests or no safe isolation ends the run without a verdict: report why.

## 2. Plan

The session that loaded this skill makes the plan. From the diff only, list the touched files and contracts, then pick the applicable vectors from [the catalog](references/attack-vectors.md), ordered by impact times probability. State each attack as a hypothesis, at most 10 per round, and note the vectors left out and why. Judge severity by what the project declares critical; without a declaration, say that severity is your own judgement.

To delegate test writing to an executor such as `smith`, send a self-contained brief (the executor may be unable to load skills): target diff, baseline command and result, attacks with their expected correct behavior, the limits above, allowed test paths and the outcome labels below.

## 3. Write and run

Follow the project's test conventions. One test per attack, named by its hypothesis, asserting the **correct** behavior, never the current bug. Confirm that the runner discovers every test; one that did not run is a coverage gap, not a pass.

| Outcome | Meaning |
| --- | --- |
| `KILLED` | The attack broke the code: the test fails because of production behavior |
| `SURVIVED` | The code behaved correctly |
| `INCONCLUSIVE` | No trustworthy verdict: faulty mock, flakiness or environment limit |

- Retry an inconclusive attack at most twice, fixing the test each time; then record it and move on.
- Run at most 3 rounds: the initial plan and two that go deeper on what was killed or nearly so.
- Reduce each `KILLED` to the smallest input or sequence that still fails.

## 4. Check before reporting

For each `KILLED`, look for evidence that the behavior is intentional: spec, ADR, project rules, code comment or an existing test. If some exists, label the finding `contestable` and cite it. Also confirm that the failure does not come from the mock or the clock.

## 5. Report

- Verdict, target and baseline command. An entirely inconclusive run is not a pass.
- Each finding: severity (`critical`, `high`, `medium`, `low`), minimal repro, expected and actual behavior.
- Survived, inconclusive and discarded attacks, with the reason for each discard.
- Every test file created, with each failing test named and a recommendation: keep it failing until the fix, skip it with a reason, or remove it. The user decides; keep the files until then.

Do not add impossible scenarios to pad the report.
