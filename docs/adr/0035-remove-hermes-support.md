---
status: Accepted
date: 2026-12-29
decision-makers: [Raphael Vieira]
---

# 0035 - Remove Hermes Agent support

## Context and Problem Statement

Oathbound shipped a Hermes package with portable skills, an experimental `advisor` skill and a reminder hook ([ADR-0026](0026-hermes-native-skill-plugin.md), [ADR-0027](0027-hermes-advisor-through-delegation-options.md), [ADR-0028](0028-hermes-advisor-reminder-hook.md)). It had no specialist agents or guards, and the global installer did not manage it. The maintainer no longer wants to support Hermes in this repository.

## Considered Options

- Remove the Hermes package, its skill, hook, tests and usage docs.
- Keep the package without further development.

## Decision Outcome

Remove Hermes support. This supersedes ADR-0026, ADR-0027 and ADR-0028, which stay as history.

### Consequences

- **Good:** one fewer host to build, test and document.
- **Bad:** `node tools/build-plugin.cjs hermes` fails with the usage error, and the `advisor` skill is no longer shipped.
- **Neutral:** existing Hermes installations are not touched. Users can disable or delete the plugin in their own profile.
- **Neutral:** research docs still mention Hermes as a source of platform facts. The removed code remains in Git history.

### Confirmation

The JS/TS test suite, `node tools/audit-docs.ts`, and a search for Hermes outside ADRs, research docs and `CHANGELOG.md`.
