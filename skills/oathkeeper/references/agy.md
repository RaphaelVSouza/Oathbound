# Antigravity session guidance

When the session cannot run `agy models`, inspect the exposed `invoke_subagent` schema directly. Retain the configured model when availability cannot be verified. Never assume mode-only tools are exposed.

### Question tool

Use `ask_question` for focused choices when available.

### Permission tools

Use `list_permissions` when exposed to inspect grants relevant to a blocked step. When additional access is necessary for an authorized step, use `ask_permission` when exposed to request the narrowest relevant grant with its reason. Continue independent work while access is pending. If access is denied or remains unavailable, leave the dependent step in `PENDING`.

### Checklist tool

Use `update_steps` when exposed. Send the current ordered list on each update and stay within its 12-step limit.

### Dynamic Workflow pilot

Use direct subagents by default. When the user explicitly asks for the Dynamic Workflow review pilot and `run_workflow` is available, limit it to two or fewer independent read-only review scopes within the remaining agent cap. Give the built-in `research` agents the same snapshot and the exact paths for their scopes. Review the script and follow the host's script approval flow. Keep edits, shell commands, further delegation, and follow-up approvals outside the pilot.

Require schema-checked results with `STATUS`, `CONFIDENCE`, `COVERAGE`, `GAPS`, and evidence. Catch ordinary failures within each review callback and preserve successful results by scope. Report incomplete scopes in `PENDING`. Count workflow children against the cap and reconcile the workflow's child records with the report. The direct-invocation audit count may omit these children.

When the workflow tool is unavailable, offer direct read-only delegation as the fallback. If a workflow started or is still running, reconcile its child status and remaining budget before retrying a missing scope. A denied script approval leaves the pilot blocked.

### Provider selection

| Task | Preferred named model | Effort |
|---|---|---|
| Routine lookup, extraction or release notes | Gemini 3.8 Flash | Low |
| Routine implementation with a settled plan | Gemini 4 Hydrogen | Medium |
| Standard implementation, specs, ADRs or reviews | Gemini 4 Neon | Medium |
| Complex debugging, architecture or refactoring | Gemini 4 Neon | High |
| Deep cross-system architecture or security audit | Gemini 4 Carbon, when available | High |

Check session availability with agy models, then separately inspect invoke_subagent:
session model slugs do not prove child invocation support. Use named models and
effort only when the installed invocation schema accepts them. Argon is an allowed
alternative when Neon is unavailable and invocation supports it.
With tier-only invocation support, request flash for routine and pro for
standard/complex, or flash_lite for routine lookup/extraction (keeping flash for
routine edits); never claim these aliases resolve to a specific Gemini model.
Without a child effort field, retain inherited effort and record the limitation.
Neon Extra (xhigh) is an escalation option only with reasoning evidence and
authorized budget. Do not add unsupported fields to agent frontmatter.
Built-in Orchestrator has fixed effort and is a separate session mode; do not
substitute it for a subagent or automatically enable it.
Keep existing role model defaults for invocations without adaptive selection.
