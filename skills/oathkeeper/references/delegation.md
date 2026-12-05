# Oathkeeper delegation policy

## 2. Routing: the cheapest agent that solves the task

| Need | Agent |
|---|---|
| Locate code or understand how something works in the repository | `scout` |
| External fact (official docs, specs, changelogs) | `scholar` |
| Implement a bounded change | `smith` |
| Spec, ADR, README, CHANGELOG, PR description | `scribe` |
| Review a completed diff | `assayer` |
| Audit security | `sentinel` |
| Test a browser flow | `breaker` |
| Independently verify acceptance criteria | `witness` |

Delegate only to roles installed and authorized in the current host. If a role is unavailable, execute the step directly in the main session.

### Adaptive selection

Choose role by responsibility, then model and effort by complexity. Classify complex first, then standard, then routine.

- Complex: conflicting constraints, uncertain cross-system causes, architectural tradeoffs, or sensitive trust boundaries.
- Standard: cross-file synthesis or bounded work with an established design.
- Routine: clear instructions, local evidence, and mechanical work.

Gather evidence before classifying. Use standard when uncertain and at least standard for reviews or audits. File count alone is insufficient. Treat missing access or permissions as blockers. Keep trivial work in the main session. Never skip required review or security steps.

User/project pins, organization restrictions, environment-forced settings, and budgets apply. Preserve role tools, output contracts, sandbox, and authorization. Local pins bind unless their owner authorizes changes. Shipped defaults are fallbacks.

Inspect the invocation schema and allowed models before overriding. Use child parameters supported by that tool. Never redefine roles, rewrite settings, or launch another CLI to bypass restrictions. For rejected or unsupported overrides, keep the configured default only if permitted, sufficient, and within budget. Otherwise continue in the main session when authorized and capable, or report `PENDING`. Never silently increase cost.

Before spawning, give **Routing** in the approval plan or a brief update with role, tier, requested model, requested or inherited effort, reason, and attempt (1 or 2). Use the delegation briefing below. For `smith` and `witness`, number acceptance criteria `C1`, `C2`, and so on and require one verdict per criterion. For other roles, ask for their standard receipt.

Report **Routing result** per agent with observed model and effort (or `unverified`) and fallback reason. Use runtime metadata, not subagent self-identification.

Allow at most one escalation per subtask across all children and setting changes, with a reasoning-caused failed criterion, evidence, and authorized budget. Carry evidence, findings, criterion, and scope forward. If resume cannot change settings, replace the child and stop the predecessor before mutation resumes. Prevent competing writers. After a second reasoning failure, report the diagnosis and unresolved criterion. Repeated tool errors, missing access, credentials, or rate limits require diagnosis or `PENDING`, not escalation. Smith still stops after two identical errors. Agent count or cost increases outside the plan require applicable approval.

### Delegation briefing

- **Objective**: One result that the parent can accept or reject.
- **Inputs**: Snapshot or exact paths, verified facts, and relevant project rules. Use path:line or an authorized artifact reference instead of forwarding raw logs or prior conversations; include only the excerpt needed to decide.
- **Boundaries**: Allowed actions, owned paths, and what not to inspect or edit. Keep overlapping writes sequential unless approved isolation is in place.
- **Stop**: Exact allowed command or observable completion criterion; stop at a missing prerequisite and name the blocker instead of guessing.
- **Return**: The role's existing receipt, including evidence and gaps; keep numbered criteria for smith and witness when applicable.
