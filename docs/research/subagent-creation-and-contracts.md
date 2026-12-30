# Subagent Creation, Contracts, and Isolation

> [!NOTE]
> This document consolidates `docs/researches/criando-subagentes.md`, using links to remove duplication with the single-agent criteria ([single-agent-vs-multi-agent-decision.md](single-agent-vs-multi-agent-decision.md)). Citations to articles, benchmarks, and platforms are inherited from the original notes without external revalidation.

## 1. Prerequisite: The Architectural Simplicity Ladder

Before creating a subagent, exhaust the four single-agent steps detailed in [single-agent-vs-multi-agent-decision.md](single-agent-vs-multi-agent-decision.md) and [context-cost-and-latency-optimization.md](context-cost-and-latency-optimization.md): deterministic workflows in code, *prompt caching*, *thinking level* tuning, and progressive disclosure (*Tool Search* / *Skills* / sandboxed execution via MCP).

In particular, local scripts via **MCP** that filter logs and massive payloads before returning them to the context reduce traffic from **~150,000 to ~2,000 tokens** without needing to instantiate subagents (see also artifact externalization in [context-cost-and-latency-optimization.md](context-cost-and-latency-optimization.md)).

---

## 2. Three Computational Criteria That Justify Subagents

A subagent should never mirror human job titles (the Conway's Law trap). Creating one is defensible only for three computational factors:

1. **Protection Against Context Saturation and Degradation (*Context Rot*):** As documented by Anthropic (*Effective Context Engineering for AI Agents*), long logs, broad file searches, and raw HTML dilute attention in the middle of the window (*lost in the middle*). The subagent isolates this noise in an ephemeral window and returns a synthesis of **50 to 200 tokens** (or **1,000 to 2,000 tokens** in complex research). The sources converge in requiring that the subtask generate **more than 1,000 tokens of disposable raw data** to offset the overhead.
2. **Parallelization of Orthogonal Lines of Work:** When subproblems are completely independent of one another (e.g., inspecting 10 distinct sources or running checks on decoupled modules), parallel execution reduces perceived latency. The **Kimi K2.5** technical report (`arXiv 2602.02276`) and the **Kimi Agent Swarm** documentation exemplify slicing broad web searches into dozens/hundreds of parallel subagents.
3. **Tool Specialization and Isolation of Conflicting Policies:** When tools have overlapping schemas, incompatible authorization levels (unrestricted read vs. destructive write), or antagonistic personas (e.g., strict auditing vs. empathetic support), separating roles avoids behavioral oscillation and improper calls (OpenAI, *Orchestration and Handoffs*).

---

## 3. Declarative Anatomy of a Specialist Subagent

The pattern adopted in harnesses such as Claude Code, Google Antigravity, and Kimi Code CLI uses Markdown files with YAML metadata (*frontmatter*) and system instructions in the body (see the complete precedence and scope rules in [orchestration-architecture-and-workflows.md](orchestration-architecture-and-workflows.md)):

```markdown
---
name: security-auditor
description: Specialist subagent for static security analysis and vulnerability detection. Invoke only to inspect changed code for injections, credential leaks, and authorization flaws.
tools:
  - read_file
  - run_command
disallowedTools:
  - write_file
  - edit_file
model: fast-tier
max_iterations: 15
---

# System Instructions (System Prompt)

You are a code security auditor focused exclusively on static analysis.

## Operating Guidelines

1. Examine the files indicated by the orchestrator strictly in read-only mode.
2. Identify OWASP Top 10 vulnerabilities, missing input sanitization, and hardcoded sensitive data.
3. Do not propose cosmetic or code-style refactorings.
4. Your final report must be strictly technical, listing: file, line, severity (Low, Medium, High, Critical), and concrete evidence.
```

### Critical Configuration Rules

- **Description with a Dispatch Trigger (`description`):** The orchestrator decides whether to invoke or ignore the subagent based on the description (OpenAI Agents SDK and Claude Code's subagent guide). Generic descriptions cause omission or random dispatch.
- **Least Privilege:** Audit or exploration subagents should not receive write or commit tools (`write_file`, `edit_file`, `git commit`).
- **Blocking Orchestration Tools on Leaf Nodes:** In harnesses such as Hermes Agent (Nous Research), Claude Code, and Kimi Code, tools such as `delegate_task`, `invoke_subagent`, `clarify`, `memory`, and `send_message` are blocked for leaf subagents, preventing infinite recursion and keeping control of state and of user communication centralized in the lead.

---

## 4. Delegation Contract: Briefings and Structured Outputs

Because subagents start in clean windows, vague briefings (e.g., *"explore the repo and find the error"*) cause duplicate searches and wasted tokens (Anthropic, *How We Built Our Multi-Agent Research System*).

### A. Five Mandatory Fields of the Delegation Briefing

1. **Single Central Objective:** What must be determined or solved.
2. **Specific Context and Inputs:** Exact file paths, complete terminal logs/errors, and already validated assumptions.
3. **Exclusion Boundaries (What NOT to do):** Untouchable files, forbidden directories, and depth limit.
4. **Stop and Validation Criteria:** Exact test command or objective termination condition.
5. **Exact Format of the Final Message:** Expected structure of the synthesis.

### B. Structured Output Contracts (`output_schema`)

- **Hermes Agent (Nous Research):** The `output_schema` parameter in `delegate_task` injects the JSON Schema into the initial prompt and validates the output before it is returned. In case of a structural error, the *harness* triggers an automatic correction round stating the exact error; the validator tolerates code fences around the JSON and, if it still fails after the correction, preserves the raw text with `schema_valid: false` so as not to discard expensive work.
- **OpenAI Agents SDK:** The `Agent.as_tool()` pattern accepts *output extractors*, injecting only the validated Pydantic object into the manager agent's history.

---

## 5. Context Isolation vs. Shared Environment State

In modern environments (Claude Managed Agents, OpenAI Agents API, Hermes Agent), subagents have **conversational isolation** (their own history), but share the **file system, environment variables, and credentials**. This creates two risks:

1. **Race Conditions in Concurrent Writes:** Multiple subagents editing the same repository or structure overwrite each other's work (in Anthropic's *Components of Agent Memory* study, retention dropped to 41/57 until the single-writer rule was imposed, reaching 57/57).
2. **Dependency Cross-Contamination:** Parallel package installations or migrations in the same runtime break the environment.

### Architectural Mitigations

- **Isolation via `git worktree`:** In Google Antigravity (`workspace: branch` in `/swarm`) and in Hermes Agent (`worktree_isolation: true`), each subagent writes and tests in an isolated directory and branch (`subagent-<id>`), returning only the *commit* and *diff* for review/merge.
- **Pass-by-Reference:** Subagents write large payloads to disk or artifact storage (`ArtifactService` in Google ADK 2.0) and return only a lightweight pointer (URI, hash, and one-line summary).

---

## 6. Behavior on the Four Metrics and Model Arbitrage

For the full table of SAS vs. MAS metrics and reference studies (`arXiv 2512.08296v3`), see [single-agent-vs-multi-agent-decision.md](single-agent-vs-multi-agent-decision.md). In short: subagents **isolate the lead's context**, but **inflate total tokens (+58% to +515%)** and only reduce cost or latency under proven heterogeneous arbitrage or real parallelism.

### Empirical Limits of Model Arbitrage

- **Weak Heterogeneity Penalty (`arXiv 2512.08296v3`, controlled study):** In centralized topologies, subagents with lower analytical capability than the orchestrator ended up on average **12.6 percentage points behind** strong homogeneous configurations, because bad data from below contaminates the lead's synthesis.
- **Haiku 5.5 Subagents in Code (Anthropic, *Optimizing for Cost and Intelligence*, Ref. 29 — internal measurement):** Across 370 repository tasks, Opus 5.5 + Haiku 5.5 dropped **32% in cost**, but lost **~4.2 pp of resolution** (72.1% → 67.9%); tuning the effort of solo Opus would deliver the same tradeoff.
- **100k Pricing Barrier in Claude Haiku 5.5 (Anthropic — internal measurement across 79 enterprise tasks):** Only **5%** of calls exceeded 100,000 prompt tokens, but because this triggers long-context billing (**5×** on all of the call's tokens), that 5% accounted for **73% of the total cost** of the batch. *Recommendation:* cap the Haiku subagent's compaction/truncation at **90,000 tokens**.
- **Where Arbitrage Worked (Anthropic, Ref. 8 and 35 — internal measurement):** In a massive defect search (**22 million tokens** in 201 parts), Opus 5.5 + Sonnet 5.5 matched the accuracy of solo Opus at **30% to 33% less cost** (although solo Claude Fable 5.2 reached the highest absolute accuracy).
- **Platform Restrictions:**
  - *OpenAI Responses API (Multi-Agent Beta):* All subagents in the hosted tree inherit the same model and tools as the root agent (no financial arbitrage between models; use restricted to focus and parallelism).
  - *Moonshot Kimi Code CLI:* Supports a `[secondary_model]` table in `config.toml` (e.g., `kimi-for-coding-highspeed`), but version 2.3.2 made delegation strictly *opt-in* to contain quota usage.

---

## 7. The Adversarial Verifier Pattern

To combat the **"early victory"** problem (when executors write *hardcoded* static mocks or verifiers approve after 1 or 2 shallow tests, documented by Anthropic in *Building Multi-Agent Systems* and in Google Antigravity's experiments):

1. **Clean Context (*Black-Box*):** The verifier does not receive the executor's history of failed attempts.
2. **Team Ratio:** In Google Antigravity (`/swarm`), the recommended ratio is **1 dedicated verifier for every 2 to 4 executor workers**.
3. **Deterministic Tooling:** Strict compilers, linters, formal verifiers (such as Lean 4 at Google Research), *race condition* detectors, and complete suites (e.g., *SWE-bench Verified*).
4. **Explicit Adversarial Prompt:**

```text
You are an adversarial verifier. Your job is not to validate that the code works, but to actively try to break it.
- Run the complete test suite; NEVER approve based on partial runs.
- Write tests with edge-case inputs, null values, and concurrent loads.
- Inspect whether the tests were statically mocked; reject fixed returns that circumvent assertions.
```

In the `arXiv 2512.08296v3` study, keeping an orchestrator as a validation gate reduced error amplification from **17.2×** (independent) to **4.4×** (centralized).

---

## 8. Mandatory Operational Controls in the *Harness*

1. **Nesting Depth and Concurrency:**
   - Maximum depth: Claude Managed Agents **1** (Claude Code supports **3**), Hermes Agent **1**, Google Antigravity **10**.
   - Maximum concurrency: OpenAI Responses API **3**, OpenAI Agents API **6**, Hermes Agent **10**, Claude Managed Agents **25** child threads (Advisor does not consume this ceiling).
   - Always impose an irreversible financial ceiling per session (`session_spend_budget`).
2. **Asynchronous Failure Visibility (*Silent Timeouts*):** 4xx/5xx failures, turn exhaustion, or timeouts must never die silently. Following the Hermes Agent pattern, the *harness* must intercept the failure and return a structured record (`status: failed, reason: timeout`) with the last useful error line; on a *zero-call timeout* (a hang before the first API call due to an invalid schema or auth), write a local diagnostic *dump* of the threads.
3. **Containing *Chatter Cascades*:** In iterative reviews or message boards, limit to **2–3 refinement cycles**, include an early exit when there is no new evidence, and designate a unilateral terminator.

---

## 9. Production Engineering Checklist

### Phase 1 — Baseline Audit

- [ ] Has the single agent been evaluated on 20 to 50 representative real tasks?
- [ ] Is *prompt caching* active with a stable read rate (*cache hit*) between 84% and 94%?
- [ ] Has the tool catalog been reduced via progressive disclosure (*Tool Search* or *Skills*)?

### Phase 2 — Subagent Definition and Scope

- [ ] Does the subtask demonstrably generate more than 1,000 tokens of disposable raw data?
- [ ] Was the split drawn along context and independence boundaries, and not by sequential phases of the same problem?
- [ ] Does the subagent follow the principle of least privilege (no write/commit in read/audit roles)?

### Phase 3 — Contracts and *Harness* Safety

- [ ] Does the briefing contain a single objective, exact paths, exclusions, and clear stop criteria?
- [ ] Does the return require a structured contract (`output_schema` / Pydantic) and pass-by-reference for heavy artifacts?
- [ ] Are there hard limits on depth, parallel concurrency, and dollar budget per session?
- [ ] Do parallel code edits use dedicated `git worktree`s?

### Phase 4 — Folding Test

- [ ] Periodically, fold the subagents back into the main loop as *skills*; if accuracy holds and latency drops, remove the subagents.
