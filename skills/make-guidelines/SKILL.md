---
name: make-guidelines
description: >-
  Write or update a project's standing engineering rules, for the codebase or
  one module, from patterns found in the code and confirmed with the user.
  Explicit user invocation only.
disable-model-invocation: true
---

# Make Guidelines

Turn how the project works into short rules that agents and people can check.

## 1. Scope and home

- No path: codebase rules. A path: rules for that subtree, recording only **deltas** from the codebase rules. Run once per module.
- Extend the project's existing `AGENTS.md` or conventions document. Create a `GUIDELINES.md` (at the root or in the module) only if there is no suitable home or the user wants a separate file, and then add just a pointer to it in `AGENTS.md`.

## 2. Detect

Before asking anything, read the existing rules, lint and formatter configs, dependency manifests, tests and representative code. Each pattern found becomes a proposed answer citing the file that shows it. If the code is inconsistent, show both patterns and ask which one is intended.

## 3. Confirm

Ask in short rounds of one related group each, recommended answer first. Cover the core topics:

1. Architecture and boundaries: layers, modules, dependency direction.
2. Error handling, logging and observability.
3. Data, migrations and sensitive data.
4. Dependencies: preferred, forbidden, and when adding one is acceptable.
5. Tests: levels, naming, what a change must prove.
6. Domain criticality: what must never break, which data matters most, what "critical" means here.

Raise other topics (feature flags, latency budgets, infrastructure, accessibility, i18n) only if the code shows they matter. Skip any the user rules out. A detected pattern becomes a rule only after confirmation; an unanswered question stays open.

## 4. Write

- One rule per bullet, imperative and checkable: "Every external call has a timeout", not "handle failures well". Add a short example only when the rule is subtle.
- No empty sections and no restating what tooling already enforces.
- A module rule that contradicts a codebase rule needs explicit confirmation as an intentional difference.
- Rules may tighten safety and permission rules, never weaken them: refuse such a request and name the conflict.
- Before changing an existing file, show the diff and wait for approval.

## 5. Report

Files written, topics covered and skipped, rules taken from code versus from answers, and open questions.
