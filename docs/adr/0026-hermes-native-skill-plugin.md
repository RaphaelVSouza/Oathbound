---
status: Superseded by ADR-0035
date: 2026-12-04
---

# 0026 - Ship Hermes skills as a native plugin

## Context and Problem Statement

Oathbound has a shared skill source and host-specific package writers. Hermes needs a discoverable package that reuses those skills without replacing the user's existing skills or implying support for other hosts' runtime controls.

## Considered Options

- Build a native Hermes plugin with namespaced skills.
- Copy skills into the profile's skill directories, adding another installation flow and risking name collisions.
- Port hooks and specialist agents at the same time, requiring a separate runtime contract.

## Decision Outcome

Ship a native skills package through the writer pattern in [ADR-0020](0020-host-package-strategies.md). Reuse `VERSION` and the shared skill selection, and register the packaged skills through the host's plugin API. The user enables the generated package in the chosen profile. Keep hooks, specialist agents, automated distribution, and the global installer out of scope.

### Consequences

Skills are addressable by namespace without overwriting user skill files. This provides no deterministic enforcement or guaranteed specialist reviews. A later runtime port needs verified event and permission mappings and its own acceptance tests. [ADR-0028](0028-hermes-advisor-reminder-hook.md) adds one narrow reminder hook; guard hooks remain out of scope.

### Confirmation

Run the package tests, Hermes plugin validation, and an isolated-profile smoke test that loads `oathbound:oathkeeper` and a bundled reference.

## References

- [Hermes plugin developer guide](https://hermes-agent.nousresearch.com/docs/developer-guide/plugins)
