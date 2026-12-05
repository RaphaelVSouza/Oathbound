---
name: create-workflow
description: Design a repeatable engineering workflow with clear steps, verification gates, and a resume point. Explicit user invocation only. Authors a recipe; never runs it.
disable-model-invocation: true
---

# Create Workflow

1. Read applicable project rules. Find an existing procedure or inspect one representative completed case. If the steps do not recur, recommend a one-off plan or an existing skill instead of creating a workflow.
2. Pick the smallest repeatable unit. Record prerequisites, allowed scope, invariants, ownership, exact read and verification commands, expected results, and conditions that stop the run. Mark unknown commands or decisions as pending; never invent them.
3. Keep dependent steps in the main session. Split work only when scopes and their mutable dependencies are independent, or when independent verification is required. Identify deterministic steps that could become scripts later; keep judgment and approvals in the main session.
4. Draft a Markdown recipe using [the workflow template](references/workflow-template.md). For behavior-preserving refactors, reuse `refactor-safely` when available; see [the layered refactor example](references/layered-refactor-example.md). Use the project's existing location or request an approved path. Never overwrite a local recipe without reviewing the diff and gaining approval.
5. Walk through one successful unit, one failed check, and a resume after a relevant change. Report the recipe path and unresolved prerequisites. Do not run the recipe, run a pilot, edit application code, or install anything as part of authoring.
