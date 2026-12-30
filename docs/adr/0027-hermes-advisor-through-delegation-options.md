---
status: Superseded by ADR-0035
date: 2026-12-05
decision-makers: [Raphael Vieira]
---

# 0027 - Route the Hermes Advisor through delegation options

## Context and Problem Statement

The executor sometimes needs a second opinion from a stronger model at a costly decision. An earlier pilot registered a plugin tool that could not call any model. In Hermes, `execute_code` scripts cannot call models or `delegate_task`, while `delegate_task` routes each task through a configured option that fixes provider, model, and reasoning effort. The advisor pattern only pays off when the advisor is stronger than the executor, consultations are rare, and answers are short; raising the executor's own effort is the cheaper baseline.

## Decision Drivers

- Choose a stronger model and effort per consultation without credentials, dependencies, or network code in Oathbound.
- Bound cost: few consultations, short answers, no consultation where local evidence or more effort suffices.
- Keep advice separate from verification and acceptance ([ADR-0021](0021-independent-acceptance-verification.md)).

## Considered Options

- A Hermes-exclusive `advisor` skill that briefs one `delegate_task` subagent on a stronger option.
- A plugin tool that calls a model through an auxiliary task.
- An `execute_code` script that shells out to another agent CLI.

## Decision Outcome

Proposed option: **the Hermes-exclusive `advisor` skill**, because routing, effort, and credentials stay in the user's delegation configuration (the `model_map` backend of the `advanced-delegation` plugin), and the package keeps no runtime code beyond skill registration. The skill consults only for a plan check before a hard-to-reverse change, after two failed verifications, or for ambiguous architecture; it picks an option stronger than the executor (`complex`-class by default, `-alt` for cross-family review, per [ADR-0007](0007-route-subagent-models-by-task-complexity.md)), allows two consultations per task, and asks for a structured answer of at most 500 words through `output_schema`. The brief carries three required blocks, `goal`, `failure_evidence` (literal, at most 40 lines), and `proposed_hypothesis`, and tells the subagent to answer only from the brief without running commands or reading files. It ships only in the Hermes package ([ADR-0026](0026-hermes-native-skill-plugin.md)) from `hermes/skills/`.

### Consequences

- **Good:** the skill loads on demand, so sessions that never consult pay no prompt overhead, and routing needs no Oathbound credentials.
- **Good:** the subagent receives only the brief, not the conversation history, which bounds input cost — _trade-off:_ advice quality depends on the brief.
- **Bad:** effort is fixed per option, and there is no output-token cap — _mitigation:_ dedicated options per model-effort pair, and a word limit in the brief and schema.
- **Bad:** `delegate_task` has no per-call toolset parameter, so the subagent inherits the session tools and advise-only is an instruction — _mitigation:_ an advisor-only directive in the brief, and a check of the child's reported actions and `git status` after each consultation.
- **Bad:** consultation depends on the executor following the triggers; nothing forces it after repeated failures.
- **Neutral:** the plugin cannot inject system messages or make consultation mandatory; [ADR-0028](0028-hermes-advisor-reminder-hook.md) adds an advisory reminder instead of a forced trigger, because advice stays optional and is not a gate.

### Confirmation

Package tests assert that `advisor` ships only in the Hermes build, `hermes plugins validate` passes, and a registration smoke test lists `advisor`. Acceptance requires a comparison on 20 to 50 real tasks: (A) the executor alone at calibrated effort, (B) the executor with this skill, (C) the stronger model alone. Accept only if B beats A's accuracy across effort levels and costs less per completed task than C; otherwise deprecate the skill.

## References

- [Hermes subagent delegation](https://hermes-agent.nousresearch.com/docs/user-guide/features/delegation)
- [Hermes code execution](https://hermes-agent.nousresearch.com/docs/user-guide/features/code-execution)
