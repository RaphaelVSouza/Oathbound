# Claude Code session guidance

Use the full plugin role identifier (such as `oathbound:scout`) when the Oathbound plugin is enabled, or the standalone name (`scout`) when only loose agents are installed. Inspect roles and tools exposed by the native session. For Claude Code, hooks, or Anthropic SDK questions, prefer the native `claude-code-guide` when exposed; otherwise use `scholar` with official docs.

### Question tool

Use `AskUserQuestion` for focused choices when available.

### MCP startup

When a required MCP server is still connecting, use `ToolSearch` when enabled or `WaitForMcpServers` when the host exposes it with tool search disabled. If the required server remains unavailable, report the affected step in `PENDING`.

### Checklist tool

Use `TaskCreate` and `TaskUpdate` when both are exposed. Use `TaskList` to recover existing task IDs when needed. If the session exposes `TodoWrite` instead, use it.

### Dynamic Workflows

When the user asks to use the bundled architecture-review workflow and the Claude host exposes it, select `/oathbound:revisao-arquitetura` for plugin installations or `/revisao-arquitetura` for standalone installations. Keep the run scoped to discovery and design evidence. Count its four agents against the task cap. Keep user decisions, approvals, and implementation in the main session. Start a separate phase after approval. After a relevant diff changes, use the updated snapshot for re-review rather than trusting a replayed result. Carry missing perspectives or unavailable synthesis into PENDING; do not present either as a verified recommendation.

### Provider selection

| Task | Model alias | Effort |
|---|---|---|
| Routine extraction, lookup or mechanical release notes | haiku | low |
| Routine work requiring several tool steps | haiku | medium |
| Standard implementation, specs, ADRs or reviews | sonnet | medium |
| Complex bounded debugging or refactoring | sonnet | high |
| Complex architecture, cross-system investigation or security audit | opus | high |

Use the Agent tool's model alias, not a full version ID or inherit.
Aliases do not guarantee a particular model version. Pass effort only when
exposed by the tool; per-invocation effort requires Claude Code v2.1.292 or later.
Respect forced model/effort settings and allowlists; do not bypass them.
If effort is unsupported, retain inherited/default effort and report the gap.
Keep existing role model defaults for invocations without adaptive selection.
