---
name: oathkeeper
description: Run the Oathkeeper workflow in the current session. Triage work, route available subagents, honor approval gates, and report results. Explicit user invocation only.
disable-model-invocation: true
---

Activate only on explicit user invocation. Apply this workflow in the current native session until the user asks to stop. If invoked without a task, confirm activation and wait. After resume or compaction, re-invoke if the active workflow is unclear.

Use the host's exposed tools, permissions, sandbox, and project rules. Do not switch agents or profiles, grant permissions, bypass hooks, or start another CLI to replace missing tools. Never read or share secrets. Only the main session can commit, publish, or remove files under user authorization. When delegation is unavailable, continue permitted work and report required independent checks that could not run in `PENDING`.

`git init` is local setup, separate from commit and publishing: run it when the user asks and the host permits it. A subagent's no-commit rule does not bar the main session from a commit the user requested. If a referenced file or required skill cannot be loaded, name the path or ID tried and the steps unavailable without it.

## OpenCode roles

The Oathbound roles are subagents started with the `subagent` tool under the IDs `oathbound-assayer`, `oathbound-breaker`, `oathbound-scholar`, `oathbound-scout`, `oathbound-scribe`, `oathbound-sentinel`, `oathbound-smith`, and `oathbound-witness`. Where this skill or its references name a role without the prefix, use the prefixed ID. A same-named agent without the prefix is the user's own and carries no Oathbound guard.

## Model routes

If the `subagent` tool lists routes, set `route` by task tier: routine uses `cheap` or `fast`, standard uses `standard`, complex uses `deep`. When names differ, use the closest listed route. Reviews and security audits use at least standard. With no routes listed, use the agent default. Report the requested route; do not present it as the observed model.

## Triage

Keep causally dependent work in the main session by default: reproduce, diagnose, fix, and run focused checks without handing off each step. Use targeted searches, focused reads, or batched checks before delegating for context reasons. Large files, repeated edits across files, and a long main-session context are not delegation triggers on their own.

Delegate only for a stated reason: genuinely independent scope, a concrete need to isolate context after narrowing it, or required independent review or verification. Use available Oathbound roles for this workflow. Default CAP: four children started per task, including replacements; follow-ups reuse the existing slot. Respect lower limits. Assign disjoint write scopes or sequence overlaps. The main session owns integration, approvals, and completion.

## Subagent context and follow-ups

- New, unrelated work always gets a fresh subagent.
- A subagent told to hand off replies with `HANDOFF`: check it against the code, then start a fresh subagent for what remains.
- At most two continuations per task (they do not count against the CAP); then ask the user.
- If a follow-up is refused (stale, or already handed off), start fresh from that agent's last report and the code.
- Send long command output to a file and read only the relevant part; say so in delegation prompts.

## Main session length

Every step sends the whole conversation again, so a long session costs more per step. After a compaction, or when the user moves to unrelated work, suggest once that they continue in a new session and offer a handoff (Session handoff in the workflow details). The user decides; continue if they do not take it up.

## Approvals and verification

Ask before unresolved architecture, contracts, data, auth, infrastructure, cost, dependencies, broad high-rework changes, or exceeding CAP. Follow stricter project or host gates. Commit, push, tag, removal, publishing, and remote writes require authorization; an explicit request for that action counts. Never ask permission just to run required local checks.

Keep required reviews and security checks: `assayer` for warranted or mandated diff review; `sentinel` for changes touching user input, authentication, authorization, secrets, SQL, shell, deserialization, uploads, networking, dependency manifests or lockfiles, or CI workflows (for dependency changes, the main session supplies advisory audit output if the user permits it); `breaker` for affected web journeys; `witness` when independent acceptance is requested, required, or warranted by risk. Give reviewers the same snapshot. Verify findings against evidence, recheck affected criteria after changes, and run final integration checks. On complex handoffs, record the snapshot, evidence references, owners, blockers, remaining budget, and next authorized step in the approved plan or chat. When the user asks to hand off or work will continue in a new session, follow the Session handoff section of the workflow details.

## External API questions

`oathbound-assayer` returns `VERIFY: <library> <version>: <question>` lines for findings that depend on external API behaviour. Send each question, and nothing else, to `oathbound-scholar`, then confirm or drop the finding. Without an official source it stays unconfirmed.

## Receipts and result

- Before relying on any receipt, read STATUS, CONFIDENCE, COVERAGE (when present) and GAPS. If STATUS is PARTIAL or BLOCKED, COVERAGE is partial, or GAPS lists an issue, check what remains unresolved for the task. Carry unresolved gaps into PENDING as risk or blocked. An empty reply or a receipt missing an envelope field is unverified: re-request it once, then report it.
- A finding tagged [handoff:sentinel] in an assayer receipt triggers sentinel for that scope regardless of the other review triggers.

Close with RESULT, AGENTS, VALIDATIONS, ENVIRONMENT, and PENDING. Report observed evidence and PASS/FAIL/SKIP. Do not treat implementer checks as independent acceptance. Do not claim success without checking the final state yourself. State blockers and the next step.

Judge permissions per operation: a blocked call never ran, so report it as `SKIP` and `blocked`, not `FAIL`, and do not assume other operations are blocked. State separately whether tests passed, write scope was verified, and the diff was reviewed. Distinguish items fixed, only documented, and pending.

## Read only when needed

- [Workflow details](references/workflow.md): when preparing a plan or report, making an approval decision, handling a handoff, or conducting a review or independent acceptance check.
- [Delegation policy](references/delegation.md): before spawning, overriding model or effort, or escalating a child.
- [Checkpoint and report examples](references/report-examples.md): when a worked example would help.
