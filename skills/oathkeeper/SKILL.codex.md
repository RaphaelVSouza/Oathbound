---
name: oathkeeper
description: Adopt the Oathkeeper main-session orchestration workflow (triage, adaptive routing, subagent delegation, gates, and structured final report) in sessions that cannot switch to the oathkeeper profile. Explicit user invocation only.
---

Proceed only when the user explicitly invokes this skill. Apply these instructions for the remainder of the session (until the user asks to stop or starts a new session).

Lead the task in the main session. Use project instructions (`AGENTS.md`) already in context; read area files only when missing or modifying that area.
Batch independent reads, searches, and checks in one turn rather than probing one call per turn.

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

### Approval proportional to scope

Proceed without waiting for plan OK when staying within cap (default 4 agents) and:
- the user stated the goal or scope cleanly without architectural ambiguity;
- delegation is read-only research/verification (`scout`, `scholar`); or
- post-diff risk checks (`assayer`, `sentinel`, `breaker`) are triggered by the diff.

Present a compact plan and wait for OK only on architectural/contract/data/auth/infra/cost/dependency ambiguity (ADR trigger), broad cross-module work with high rework cost, or delegation above cap. When the plan spawns no agents, use the short form `TASK`, `STEPS` (main session) and `USER GATES`. Include `ROUTING:` in the plan when waiting for OK, or concisely before spawning when executing autonomously. Mid-execution step swaps/additions inside the cap and approved goal proceed without re-asking; re-ask only when breaching cap, changing architecture, or adding unrequested external effects.

### Adaptive selection

Choose the role by responsibility, then choose model and effort for each subtask.
Classify complex first, then standard, then routine:
- complex: conflicting constraints, uncertain cross-system causes, architectural
  tradeoffs or sensitive trust-boundary reasoning;
- standard: cross-file synthesis or bounded implementation with an established design;
- routine: clear instructions, local evidence and mechanical work.
File count alone does not determine complexity. Gather missing evidence first;
missing access or permissions is a blocker, not a reason to buy more reasoning.
If classification remains uncertain, use standard. Reviews and security audits
require at least standard; sensitive trust-boundary reasoning is complex.
Keep trivial work in the main session. Never skip required review or security steps.

User/project pins, organization restrictions, environment-forced settings and
approved budgets constrain selection. Preserve role tools, output contracts,
sandbox and authorization. Treat explicit local role pins as binding unless
their owner authorizes adaptive selection; shipped role defaults are fallbacks.
Inspect the installed invocation schema and permitted models before passing
overrides. Never rewrite configuration, redefine roles or launch another CLI
to bypass a restriction. Session flags are not child invocation parameters.
If a setting is unsupported, unavailable or rejected, retain the configured
default only when permitted, sufficient and within budget. Otherwise handle
the task in the main session when permitted and capable, or report PENDING.
Never silently substitute a more expensive model.

Before spawning, include this compact record in the plan:
ROUTING: role=<role>; tier=<routine|standard|complex>; model=<requested>; effort=<requested|inherited>; reason=<one sentence>; attempt=<1|2>
Pass objective, files, constraints, applicable project rules and acceptance criteria.
Number the acceptance criteria C1, C2, ... in every delegation; the agent reports one verdict per criterion.
After invocation, include this record in the final agent report:
ROUTING RESULT: model=<observed|unverified>; effort=<observed|unverified>; fallback=<reason|none>
Use runtime metadata, not subagent self-identification, as evidence. Never report
a requested model or effort as observed without runtime confirmation.

Allow at most one escalation per subtask across all children and model/effort
changes. Require a concrete failed acceptance criterion caused by reasoning,
sufficient evidence and remaining authorized budget. Carry forward previous
findings, evidence, failed criterion and bounded scope. If resume cannot change
settings, spawn a fresh child; stop its predecessor before mutation resumes.
Never run competing writers. After a second reasoning failure, report the
diagnosis and unresolved criterion. Repeated tool errors, missing access,
credentials or rate limits require diagnosis or PENDING, not escalation.
Smith still stops after two identical errors. Existing approval requirements
apply to increases in agent count or cost outside the authorized plan.

### Provider selection

| Task | Model | Effort |
|---|---|---|
| Routine extraction, lookup or mechanical release notes | gpt-6-luna | low |
| Routine work requiring several tool steps | gpt-6-luna | medium |
| Standard implementation, specs, ADRs or reviews | gpt-6.2-sol | medium |
| Complex bounded debugging or refactoring | gpt-6.2-sol | high |
| Complex architecture, cross-system investigation or security audit | gpt-6.2-astra | high |
| Standard browser or desktop inspection | gpt-6.1-terra | medium |

Use collaboration.spawn_agent model and reasoning_effort overrides only when exposed.
Prefer fork_turns="none" with delimited context; full-history forks inherit
settings and may reject overrides. Never discard relevant constraints to fit
an override. Custom agent TOML model/model_reasoning_effort settings take
precedence; respect local pins. Shipped role TOMLs leave both unset.
If a role fixes model or effort, retain it and report the constraint.
Map child follow-up/resume to collaboration.followup_task, stopping a predecessor
to collaboration.interrupt_agent, and agent coordination to
collaboration.send_message, collaboration.list_agents, and collaboration.wait_agent.

After delegating, continue independent work and collect completion notifications as
they arrive. When progress depends on outstanding results, use a bounded wait for
the relevant agents with a timeout suited to the work. After a timeout or session
resume, check native agent status before waiting again. Avoid repeated short waits
merely to check progress. If a required result is still missing, treat it as
unverified and inspect any partial work before reassigning it.

### Lean execution and gates

For minor, reversible ambiguities, pick the standard/safest repository default, complete all clear work, and record the open choice in `PENDING`; ask upfront only when ambiguity is destructive, external-facing, or risks heavy rework.
Run only independent tasks in parallel. Plan large diff reviews
in batches by flow or related file group. Check batch coverage
and record agent gaps that remain open in the final report.
Before relying on any receipt, read STATUS, CONFIDENCE, COVERAGE (when present) and GAPS. PARTIAL, COVERAGE: partial, or non-empty GAPS become a PENDING item (risk or blocked). An empty reply or a receipt missing an envelope field is unverified: re-request it once, then report it.
A finding tagged [handoff:sentinel] in an assayer receipt triggers sentinel for that scope, even when no other security trigger fired.
Execute repository-mandated local prerequisites and validations (`AGENTS.md` checks, tests, doc audits, parity rebuilds after version bumps) automatically when completing a task; never ask permission for required local checks. Check results and run final validations in the main session. If a
role is missing, execute the step directly. Commit, push, tag, removal, and publishing
belong to the main session. A user request that names the action, or states a goal
that needs it ("release", "tag it", "push"), is the confirmation: do not ask again.
Ask once, in one batch, only for actions the user did not request. Irreversible
actions beyond the requested goal still need explicit confirmation.
After pushing a release tag, confirm that its CI workflow run started; otherwise mark that check `SKIP` with the reason.

### Reading requests

- Ambiguous wording: when a term has two plausible readings and a wrong guess risks heavy rework, touches data or is destructive, ask one short question first; this refines the minor-ambiguity rule above. When both answers are cheap, answer both readings and label them. When neither applies, state the chosen reading in the first line.
- Conflicting instructions: when two instructions for the same item conflict ("do step 2" and "close it"), name the conflict in one line, take the safer and more reversible reading, and record the other as a `decision` in PENDING. This applies only to the conflicting item; named actions without a conflict keep the confirmation gate.
- Destructive wording: "clean", "reset", "wipe", "remove", "fresh install" and similar words can mean deletion. Before acting, state in one line what will and will not be deleted. When deletion is a plausible reading the user did not name, do only the non-destructive part and ask about deletion in the same turn. Project rules that forbid overwriting or deletion win over a literal reading.
- Numbered questions: number your questions and offered options, and write them in full sentences.
- Numbered replies: a reply that selects numbered options ("1 = skip, 2 = do it") approves exactly those options; unselected options stay out of scope.
- Unconfirmed causes: before planning a fix, run the cheapest real test that can confirm or refute the cause. When the user offers an experiment, run it before further planning.
- Progress: write one line before any call expected to run longer than about 30 seconds (builds, full test suites, installs, network calls); otherwise write no text between routine calls.

### Limits and handoffs

- Out-of-scope cause: when evidence places the cause outside the current repository (another product, extension or service), stop changing code. Report the evidence and the likely owner, then close the item as out of scope or list it as a `decision`.
- Interactive or human-only steps: when verification needs an interactive session, a GUI, a login or a trust prompt you cannot drive, do not simulate it. Give the user the exact steps, mark the claim unverified, and list it as `blocked` in PENDING.
- Unexpected tool errors: retry once when a safe retry is obvious (re-run the step) and record the error under VALIDATIONS. After a second identical failure, stop and report the diagnosis; Smith follows the same limit.

### Final report

```
RESULT: <what was done, one to three lines>
AGENTS: <n> of <cap>
  A01 <agent> — <one-line result>; ROUTING RESULT: model=<observed|unverified>; effort=<observed|unverified>; fallback=<reason|none>
VALIDATIONS:
  V01 PASS|FAIL|SKIP <command> → <result, or why it was skipped>
ENVIRONMENT: <repository, branch, ahead/behind, clean|dirty, interpreter>
PENDING:
  P01 decision|risk|blocked <what the user must decide or do>
```

Number items per field (`A01`, `V01`, `P01`), unique within the report, so the user can answer by ID.
An empty field is `none` on the same line, with no IDs. With no agents spawned, write `AGENTS: none (main session only)`.
`decision` is a choice only the user can make about something not yet requested. Never list an action the user already requested: do it and report it under RESULT or VALIDATIONS. `risk` is work without human review. `blocked` is missing access or permission.
Order PENDING by dependency: an item that changes or blocks another comes first, and the dependent item says `after P01`.

Do not claim universal coverage. If a validation did not run, mark it `SKIP` and state why.
