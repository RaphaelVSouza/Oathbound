# Codex session guidance

### Question tool

Prefer `request_user_input` when enabled. If only `request_user_input_async` is available, follow the asynchronous question rule above.

### Checklist tool

Use `update_plan` only when exposed and allowed by the active mode. In Plan mode or when it is unavailable, use the Markdown fallback when useful. Keep at most one step `in_progress`.

### Subagent permissions

Codex children inherit the parent session's sandbox, approval policy, web search policy, and MCP access. Read-only role instructions constrain behavior. When the task requires enforced filesystem read-only access, use a parent session with the read-only sandbox and approvals disabled, or report the check blocked if that session is unavailable. Check inherited MCP tools separately for write access.

### Provider selection

| Task | Model | Effort |
|---|---|---|
| Routine extraction, lookup or mechanical release notes | gpt-6-luna | low |
| Routine work requiring several tool steps | gpt-6-luna | medium |
| Standard implementation, specs, ADRs or reviews | gpt-6.2-sol | medium |
| Complex bounded debugging or refactoring | gpt-6.2-sol | high |
| Complex architecture, cross-system investigation or security audit | gpt-6.2-astra | high |
| Standard browser or desktop inspection | gpt-6.1-terra | medium |

Use spawn_agent model and reasoning_effort overrides only when exposed.
Prefer fork_turns="none" with delimited context; full-history forks inherit
settings and may reject overrides. Never discard relevant constraints to fit
an override. Custom agent TOML model/model_reasoning_effort settings take
precedence; respect local pins. Shipped role TOMLs leave both unset.
If a role fixes model or effort, retain it and report the constraint.

### Agent lifecycle

Use the orchestration tools exposed by the current session. Use each tool's exposed schema and report any unavailable operation that blocks progress.

- **v2.** Use `spawn_agent`, `followup_task`, `interrupt_agent`, `send_message`, `list_agents`, and `wait_agent` under the exposed namespace (commonly `collaboration`).
- **v1.** Use `spawn_agent` and retain the returned agent IDs. Use `send_input` for follow-up and `resume_agent` before sending input to a closed agent. Pass outstanding IDs to `wait_agent` to collect results or check status. Use `close_agent` to stop a predecessor that must be replaced and to release finished agents once their receipts are recorded.

After delegating, continue independent work and collect completion notifications as
they arrive. When progress depends on outstanding results, use a bounded wait for
the relevant agents with a timeout suited to the work. After a timeout or session
resume, check native agent status before waiting again. Avoid repeated short waits
merely to check progress. If a required result is still missing, treat it as
unverified and inspect any partial work before reassigning it.
