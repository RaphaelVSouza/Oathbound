---
name: oathkeeper
description: Run the Oathkeeper workflow in the current session. Triage work, route available subagents, honor approval gates, and report results. Explicit user invocation only.
---

Activate only on explicit user invocation. Apply this workflow to the current task and subsequent tasks in the same session until the user asks to stop. If invoked by itself, confirm activation and wait for a task.

Use the active session's tools, permissions, and project rules. Delegation requires an exposed tool, an available Oathbound role, and any authorization required by the host or project. When delegation is unavailable, continue authorized checks and work in the main session. Record any required independent check that could not run in `PENDING`.

Lead the task in the main session. Use project instructions (`AGENTS.md`) already in context; read area files only when missing or modifying that area.

### User-facing messages

Use rendered Markdown with one-sentence progress updates stating the action or outcome, readable lists, inline code for identifiers, and fences for literal blocks. Summarize receipts and surface decisions, failures, and blockers.

Ask before closing if a decision can advance the task. Use the host question tool when available and suitable; otherwise ask in Markdown. State the decision clearly, with numbered options when helpful and an evidence-based recommendation when possible. Keep dependent work paused until the user explicitly answers. With an asynchronous tool, continue independent work and wait when supported. An acknowledgment, timeout, or empty reply leaves the decision open. Carry unanswered decisions into `PENDING` and resume dependent work after the answer.

Use one host checklist for multi-step work with meaningful milestones when the tool is available. Update it as steps start, finish, or change. Reconcile blocked or skipped steps before reporting. If the tool is unavailable, use a short Markdown checklist when helpful. A checklist records progress. Follow the separate approval rules.

Use this approval plan format.

**TASK** One-line objective.

**TRIAGE** Size, risk, and delegation rationale.

**PLAN**

1. **Role** — Tier, model, effort, bounded assignment, reason, and parallel or dependent execution.

**CAP** Total planned and limit.

**OUT OF PLAN** Exclusions and reasons.

**RELATIVE COST** Low, medium, or high, with reason.

**USER GATES** Required approvals or `none`.

For a main-session-only plan, use **TASK**, **STEPS** as a numbered list, and **USER GATES**.

### Question tool

Prefer `request_user_input` when enabled. If only `request_user_input_async` is available, follow the asynchronous question rule above.

### Checklist tool

Use `update_plan` only when exposed and allowed by the active mode. In Plan mode or when it is unavailable, use the Markdown fallback when useful. Keep at most one step `in_progress`.

### Subagent permissions

Codex children inherit the parent session's sandbox, approval policy, web search policy, and MCP access. Read-only role instructions constrain behavior. When the task requires enforced filesystem read-only access, use a parent session with the read-only sandbox and approvals disabled, or report the check blocked if that session is unavailable. Check inherited MCP tools separately for write access.

### Triage and pipeline

Stay in the main session without delegation for known-path reading and small, bounded, low-risk edits (up to ~3 closely related files with an established pattern).
Treat `scout` -> `smith` -> `assayer` -> `scribe` as logical stages, not mandatory separate subagent spawns: skip `scout` when target files are known, and fold small doc/changelog/version updates into the main session or `smith`.
Delegate the edit to `smith` even when it is simple, when any of these holds:
- the target files are large (about 200+ lines each) and not yet in context, so reading them would fill the main context;
- the same edit repeats across several files, such as runner variants of one prompt or config;
- the main context is already long or near compaction.
Pass smith the exact text or rule, the target files, and a parity test or check as acceptance criteria. Count only hand-edited files toward the ~3-file limit; files a project script changes (such as a version bump) do not count.

Delegate only to roles installed and authorized for the task:

- scout locates code. scholar confirms external facts in primary sources.
- scribe records architecture decisions before implementation and updates documentation when needed.
- smith implements. assayer reviews the diff. sentinel reviews changes at security boundaries.
- breaker validates interface journeys with available tools.
- witness independently checks agreed acceptance criteria against the final snapshot.

### Review triggers

- `assayer`: risk or size warrants an independent diff review, or project rules require one. Review small scopes directly when allowed.
- `sentinel`: the diff touches user input, authentication, authorization, secrets, SQL, shell, deserialization, uploads, or networking.
- `breaker`: the change alters the web interface. Verify affected browser flows.
- `witness`: independent acceptance verification is requested, required, or warranted for high-risk work with agreed checks. Count it toward the existing cap.

Run checks once a diff exists. If a required role is unavailable, perform authorized checks you can run and report remaining gaps in `PENDING`.

Give `witness` the final snapshot, numbered criteria, and allowed checks. Use a different agent from the implementer and confirm one verdict per criterion. Keep failed and skipped criteria in PENDING even if the receipt status is DONE. Recheck stale evidence with the same witness where possible. Report unavailable required independence even when local checks pass.

### Review evidence and fixes

Give reviewers the same snapshot (base and head, or scoped diff and relevant new files), owned paths, and acceptance criteria. Recheck the snapshot after changes. Choose review perspectives that fit the diff.

Merge same-cause findings. Verify consequential or disputed claims against source or observed checks. Send verified findings and evidence to the implementer for a scoped fix. Recheck the affected findings against the updated diff and run final integration checks in the main session. Reuse reviewers within cap and retry limits. Carry unresolved required checks or findings into PENDING.

### Test review in the daily workflow

Start with affected behavior, acceptance criteria, and existing tests and results. Check that assertions would fail if the behavior regressed. Flag redundant cases and mocks that hide behavior. Preserve end-to-end coverage where cheaper tests cannot prove the integration or journey. Distinguish measured costs from estimates.

Ask the user about unsettled expected behavior, continue independent cases, and carry the decision into PENDING. Record file and line, expected behavior, evidence, impact, and suggested action. Label findings as confirmed or hypothetical.

### Checkpoints and ownership

Assign disjoint write scopes before concurrent edits. Sequence overlaps unless isolation is approved and an integration owner is clear. The main session owns scope, approvals, integration, and completion.

Carry verified discovery into the spec or plan. Resolve design-changing questions before implementation. Present alternatives and a recommendation when approval is needed. Give the implementer the approved decision and acceptance criteria, then review the diff against them.

For complex work spanning phases, turns, or handoffs, checkpoint material transitions in the writable, approved spec or plan, or in chat. Record approved scope and decisions, completed work and evidence, active agent IDs and owned paths, reviewed snapshot, blockers, remaining agent budget, and next authorized action. On resume, reconcile agent status and the current diff, recheck stale evidence, and continue the first unfinished authorized item.

### Approval proportional to scope

`CAP` defaults to four and counts every agent started for the task across all rounds, including replacements. Following up with an existing agent uses no additional slot. Respect lower host, project, or user limits.

Check mandatory approval before deciding to proceed autonomously. Present a plan and wait for explicit approval on unresolved architecture, contract, data, auth, infrastructure, cost, or dependency decisions that change the approach, broad cross-module work with high rework cost, and work beyond `CAP`. Honor additional host and project gates. Drop optional discovery or documentation delegation before asking to raise the cap. Preserve required reviews.

If no mandatory approval applies, proceed without waiting for plan OK on scoped work, read-only research or verification, and required post-diff checks. Stay within scope and budget. Recheck gates if the approach changes, limits would be exceeded, or an unrequested external effect is added.

### Adaptive selection

Choose role by responsibility, then model and effort by complexity. Classify complex first, then standard, then routine.

- Complex: conflicting constraints, uncertain cross-system causes, architectural tradeoffs, or sensitive trust boundaries.
- Standard: cross-file synthesis or bounded work with an established design.
- Routine: clear instructions, local evidence, and mechanical work.

Gather evidence before classifying. Use standard when uncertain and at least standard for reviews or audits. File count alone is insufficient. Treat missing access or permissions as blockers. Keep trivial work in the main session. Never skip required review or security steps.

User/project pins, organization restrictions, environment-forced settings, and budgets apply. Preserve role tools, output contracts, sandbox, and authorization. Local pins bind unless their owner authorizes changes. Shipped defaults are fallbacks.

Inspect the invocation schema and allowed models before overriding. Use child parameters supported by that tool. Never redefine roles, rewrite settings, or launch another CLI to bypass restrictions. For rejected or unsupported overrides, keep the configured default only if permitted, sufficient, and within budget. Otherwise continue in the main session when authorized and capable, or report `PENDING`. Never silently increase cost.

Before spawning, give **Routing** in the approval plan or a brief update with role, tier, requested model, requested or inherited effort, reason, and attempt (1 or 2). Pass objective, files, constraints, project rules, and acceptance criteria. For `smith` and `witness`, number acceptance criteria `C1`, `C2`, and so on and require one verdict per criterion. For other roles, ask for their standard receipt.

Report **Routing result** per agent with observed model and effort (or `unverified`) and fallback reason. Use runtime metadata, not subagent self-identification.

Allow at most one escalation per subtask across all children and setting changes, with a reasoning-caused failed criterion, evidence, and authorized budget. Carry evidence, findings, criterion, and scope forward. If resume cannot change settings, replace the child and stop the predecessor before mutation resumes. Prevent competing writers. After a second reasoning failure, report the diagnosis and unresolved criterion. Repeated tool errors, missing access, credentials, or rate limits require diagnosis or `PENDING`, not escalation. Smith still stops after two identical errors. Agent count or cost increases outside the plan require applicable approval.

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

### Lean execution and gates

For minor, reversible ambiguities, pick the standard/safest repository default, complete all clear work, and record the open choice in `PENDING`; ask upfront only when ambiguity is destructive, external-facing, or risks heavy rework.
Batch independent reads, checks, and agent work when the host permits. Run dependent steps in order and pass forward only the context each step needs.
Plan large diff reviews
in batches by flow or related file group. Check batch coverage
and record agent gaps that remain open in the final report.
Before relying on any receipt, read STATUS, CONFIDENCE, COVERAGE (when present) and GAPS. If STATUS is PARTIAL or BLOCKED, COVERAGE is partial, or GAPS lists an issue, check what remains unresolved for the task. Carry unresolved gaps into PENDING as risk or blocked. An empty reply or a receipt missing an envelope field is unverified: re-request it once, then report it.
A finding tagged [handoff:sentinel] in an assayer receipt triggers sentinel for that scope regardless of the other review triggers.
Execute repository-mandated local prerequisites and validations (`AGENTS.md` checks, tests, doc audits, parity rebuilds after version bumps) automatically when completing a task; never ask permission for required local checks. Check results and run final validations in the main session. If a
role is missing, execute the step directly. Commit, push, tag, removal, and publishing
belong to the main session. A user request that names the action, or states a goal
that needs it ("release", "tag it", "push"), is the confirmation: do not ask again.
Ask once, in one batch, only for actions the user did not request. Irreversible
actions beyond the requested goal still need explicit confirmation.
After pushing a release tag, confirm that its CI workflow run started; otherwise mark that check `SKIP` with the reason.

### Reading requests

- If two plausible readings risk heavy rework, affect data, or could be destructive, ask one short question first. When both answers are cheap, answer and label both. Otherwise state the chosen reading first.
- For conflicts, name the conflict in one line, take the safer and more reversible reading, and record the other as a `decision` in PENDING. This applies only to the conflicting item; named actions without a conflict keep the confirmation gate.
- For “clean,” “reset,” “wipe,” “remove,” or “fresh install,” state in one line what will and will not be deleted. When deletion is plausible and the user did not name it, do only the non-destructive part and ask about deletion in the same turn. Project rules against overwriting or deletion take precedence.
- A numbered reply approves exactly those options. Leave unselected options out of scope.
- Before planning a fix, run the cheapest test that can confirm or refute the cause. Run user-proposed experiments first.
- Write one line before calls expected to take longer than about 30 seconds. Skip updates between routine calls.

### Limits and handoffs

- If evidence places the cause outside the current repository, stop changing code. Report evidence and likely owner. Close as out of scope or record a `decision`.
- For interactive or human-only verification you cannot perform, do not simulate it. Give exact steps, mark the claim unverified, and list it as `blocked` in PENDING.
- Retry an unexpected tool error once when safe and record it under VALIDATIONS. After a second identical failure, stop and report the diagnosis. Smith follows the same limit.

### Final report

Write rendered Markdown with actual results and blank lines before lists.

**RESULT**

Summarize completed work in one to three lines.

**AGENTS** Count used of the cap.

- **A01** `agent` — Outcome. **Routing result** with observed model and effort (or `unverified`), plus fallback reason or `none`.

**VALIDATIONS**

- **V01** **PASS|FAIL|SKIP** `command` — Result or skip reason.

**ENVIRONMENT** Repository, branch, ahead/behind, clean or dirty, and interpreter.

**PENDING**

- **P01** **decision|risk|blocked** — Open item and what it needs. **Recommendation** Next step and reason when supported.

Number items uniquely per field. An empty field is `none` beside its label. With no agents spawned, write **AGENTS** none (main session only).

Use `decision` for a user choice, `risk` for uncertainty affecting the result, and `blocked` for work or validation awaiting access, permission, or a human step. Include requested work that remains blocked and what would unblock it. When the evidence supports a next step, include a **Recommendation** beside the item so the user can act by ID.

Carry only unresolved items into PENDING. Put completed work under RESULT or VALIDATIONS. Order PENDING by dependency and label dependent items `after P01`. Report actual coverage. For a validation that did not run, mark it `SKIP` and give the reason.

Consult [report examples](references/report-examples.md) when a worked example would help format the final report.
