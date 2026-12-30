# Advisor Pattern: Architecture, Evidence, and Limits

> [!NOTE]
> This document consolidates two notes on the Advisor Pattern inherited from `docs/researches/`. All numbers come from technical publications, vendor internal measurements, and benchmarks cited in the original notes; the sources have not been externally revalidated.

The **Advisor Pattern** (*Advisor Strategy*) is a topological inversion of the classic *Orchestrator-Workers* model: an economical model drives the continuous operational loop and consults a frontier model on demand only for targeted strategic guidance.

For the prior decision of staying with a single agent or adopting subagents, see [single-agent-vs-multi-agent-decision.md](single-agent-vs-multi-agent-decision.md). For operational rules on `max_tokens` and the cache break-even point, see also [context-cost-and-latency-optimization.md](context-cost-and-latency-optimization.md).

---

## 1. Mandatory Prior Baseline

Before attaching an Advisor model, the **single agent** baseline must be optimized and measured:

1. **Context Engineering and *Prompt Caching*:** Cached static prefixes (instructions and tool schemas) reduce re-read costs by **80% to 90%** (or **83% to 86%**, with factors of **4.8× to 7.2×**, according to Anthropic measurements on the Claude API).
2. **Reasoning Effort Sweep (*Thinking Levels*):** Evaluate the executor model at `low`, `medium`, and `high`. Anthropic's technical documentation (*Optimizing for Cost and Intelligence*) reports that, in many coding scenarios, adjusting the model's own internal effort produces a cost/accuracy trade-off equivalent or superior to attaching an Advisor, without adding a multi-model dependency.
3. **Audit of Prompts and *Skills*:** Remove redundant legacy cognitive instructions (e.g. "check twice", manual *scratchpads* that conflict with native reasoning) and load tools on demand via *Tool Search* or *Skills* (up to 85% reduction in schema overhead).

---

## 2. Inverted Topology, Mechanics, and API Surfaces

- **Traditional Topology (*Orchestrator-Workers*):** An expensive frontier model plans, decomposes tasks, and dispatches economical workers in isolated windows.
- **Advisor Strategy (Inverted Topology):** A lighter, more economical model (**Executor**, e.g. Claude Sonnet or Haiku) drives the session end to end — interacts with the user, maintains the ReAct loop, executes tools (`bash`, read/edit, search), and inspects results. When facing a complex fork, logical impasse, or critical architectural decision, it consults a frontier model on demand (**Advisor**, e.g. Claude Opus or Claude Fable).

```text
Traditional Topology (Orchestrator-Workers):
[Frontier / Expensive Model] (Plans, Decomposes, Synthesizes)
       │          │          │
       ▼          ▼          ▼
   [Worker 1] [Worker 2] [Worker 3] (Fast / Cheap Models)

Advisor Strategy (Inverted Topology):
[User / Task] ──> [Executor / Economical Model] (ReAct Loop, Tools, Files)
                         │  ▲
         Consults plan   │  │  Returns concise guidance (400-700 tokens)
             when blocked▼  │
                 [Advisor / Frontier Model] (No tools, no contact with the user)
```

### Execution Rules and Documented Surfaces

- **No explicit decomposition:** There is no partitioning into parallel subtasks, worker *pools*, or orchestration graphs.
- **Strict functional isolation:** The Advisor **never executes tools** and **never responds directly to the user**; it acts exclusively as a planning oracle.
- **Compact output:** The Advisor emits short plans of **400 to 700 tokens** of text (or **1,400 to 1,800 tokens** when it includes expanded reasoning/*thinking*, as recorded in the architecture guides), containing corrections, next steps, or a *stop signal*.
- **Anthropic platform surfaces (inherited from the notes):**
  - *Claude Messages API:* Native server tool `type: "advisor_20260301"` (beta header `anthropic-beta: advisor-tool-2026-03-01`), executed within the same HTTP cycle without manual context management by the client.
  - *Claude Managed Agents:* Block `advisor: {"type": "enabled", "model": "..."}` running in a managed thread (`anthropic.advisor`), which does not consume the default limit of 25 subagent child threads and does not appear in common listings.

---

## 3. Documented Structural Advantages

When applicable, the pattern offers four advantages over classic delegation to subagents:

1. **Zero coordination and routing overhead:** Eliminates orchestration graphs, concurrency management, and initialization of worker *pools*.
2. **Preservation of operational context integrity:** Unlike disposable subagents that lose subtle details in synthesis ("telephone game"), the executor retains the continuous session history and the side effects of tools.
3. **Frontier pricing confined to compact outputs:** Verbose exploration and tool calls run at executor rates; the premium model charges only for the concise plan returned as a tool result.
4. **Protection against the sequential penalty:** In tasks with rigid causal dependency ($N+1$ depends on $N$), in which subagents degraded between -39% and -70% on *PlanCraft* (`arXiv 2512.08296v3`), the Advisor pattern preserves unified sequential execution in the executor.

---

## 4. Behavior of the Four Architectural Metrics

| Metric | Behavior in the Advisor Pattern | Technical Rationale |
| :--- | :--- | :--- |
| **(a) Total Tokens** | **Increase moderately** (does not reduce aggregate tokens) | The Advisor tool schema adds about **1,000 prompt tokens per request** (amortized via *prompt caching* in subsequent turns). Each consultation resends the accumulated history to the Advisor and adds 400–700 output tokens to the context. |
| **(b) Main Agent Context** | **Preserves linear history** | Does not shrink the context, but preserves causal coherence: the advice enters as a structured tool result in the executor's own history. |
| **(c) Dollar Cost** | **Highly sensitive to consultation frequency and the rate gap** | Stays close to the executor's cost while it works alone; however, if there are many consultations or low marginal gain, the Advisor's premium rate makes the session more expensive than the single model. |
| **(d) Latency** | **Increases at consultation points (critical path)** | Consultations occur synchronously and blocking (*in-turn*): the executor pauses until the frontier model's inference completes. |

---

## 5. Empirical Evidence and Divergence Between Generations (2026)

The measurements reported by Anthropic and related benchmarks show **direct divergence in effectiveness** between the initial launch tests (April–July 2026) and later evaluations on more capable models (November 2026). The data below must not be generalized beyond the tested models and tasks.

### A. Favorable Results (April to July 2026)

- **SWE-bench Multilingual (Anthropic, *"The Advisor Strategy"*, April 9, 2026 — vendor internal measurement):**
  - *Scope:* Average over 5 attempts of 300 coding problems in 9 languages; Claude Sonnet 4.6 (executor, high effort, bash/edit, no adaptive *thinking*) + Claude Opus 4.6 (advisor).
  - *Result:* **+2.7 percentage points** in accuracy and **-11.9% in dollar cost per completed task** vs. Sonnet 4.6 solo.
- **BrowseComp (Anthropic, *"The Advisor Strategy"*, April 9, 2026 — vendor internal measurement):**
  - *Scope:* 1,266 web browsing problems; Claude Haiku (executor) + Claude Opus 4.6 (advisor).
  - *Result:* Accuracy jumped from **19.7%** (Haiku solo) to **41.2%** (Haiku + Opus Advisor), costing **85% less per task** than Sonnet solo (although **29% below** Sonnet solo's absolute score).
- **DeepSWE (Datacurve, `arXiv 2607.07946` — independent benchmark with programmatic verifiers):**
  - *Scope:* 113 long-horizon software engineering tasks; Claude Sonnet 5 at low effort + Advisor.
  - *Result:* **+23 percentage points** in resolution over Sonnet 5 solo at low effort.

### B. Diminishing Returns and Unfavorable Results (November 2026)

*Source: Anthropic technical documentation (*"Optimizing for Cost and Intelligence"*, internal measurements consolidated up to November 9, 2026) and official Cookbook.*

- **Internal Repository Benchmark (370 complex coding problems):**
  - *Configuration:* Claude Opus 5.5 at high effort (executor) + Claude Fable 5.1 (advisor).
  - *Result:* Accuracy went from **88.4% to 90.1% (+1.7 pp)**, classified by Anthropic as at the **edge of run-to-run noise**.
  - *Economic impact:* Cost per attempt jumped from **$1.38 to $2.92 (~2.1× more expensive)**.
  - *Anthropic's diagnosis:* The pair fell exactly on the natural effort curve of Opus 5.5 itself — raising the internal effort of Opus 5.5 would have delivered an equivalent result without the Advisor.
- **Chartography Benchmark (100 chart interpretation tasks):**
  - *Configuration:* Claude Opus 5.5 at low effort + Claude Fable 5.1 (advisor).
  - *Result:* Drop of **7 percentage points** (61.7 vs. 68.7 solo).
  - *Cause:* The executor consulted the Advisor on only **1 of 300 tasks** evaluated; the tool schema merely inflated the initial prompt without adding cognitive value.
- **Impact Report in the Cookbook (*Consult an Advisor*, Managed Agents):**
  - In a **$0.21** test session (15,553 input tokens / 8,491 output), a single consultation with the Advisor (603 input / 2,468 output) cost **$0.07 (one third of the session's total spend)**.

---

## 6. Failure Modes and Adoption Protocol

### Four Documented Failure Modes

1. **Under-Consultation:** More capable models overestimate their own confidence and ignore the advisor. On *SWE-bench Pro* (20 problems, Claude Sonnet 5.5 at high effort), the executor **did not consult the Opus 5.5 Advisor on any of the 20 tasks**, even with recommendations in the prompt. *Mitigation:* Define explicit triggers in the prompt (e.g. consult before structural changes or after two consecutive test failures).
2. **Over-Consultation:** Instructing frequent consultations (e.g. for every file read) makes the cost exceed full execution on the frontier model. *Mitigation:* Cap `max_uses` (e.g. `2` or `3`) in the API and impose a financial ceiling per session.
3. **API Billing Myopia:** In Anthropic's Messages API, the top-level `usage` block counts only the executor's tokens; the Advisor's tokens come separately per iteration. *Verification:* Always sum the child iterations in cost dashboards.
4. **Redacted Responses (*Encrypted / Redacted Advice*):** Newer Advisor models may return encrypted advice as `[{"type": "redacted"}]` blocks to the client — the executor model reads the advice on the server, but external observability loses visibility of the generated plan.

### Mandatory Adoption Protocol (A/B/C Test)

Before adopting the pattern in production, evaluate a sample of **20 to 50 real tasks** in three arms:

1. **Arm A:** Executor model alone (sweeping `low`, `medium`, and `high` effort).
2. **Arm B:** Executor model paired with the Advisor (`max_uses` capped).
3. **Arm C:** The Advisor's model running alone end to end.

**Approval criterion:** Arm B is justified only if it beats the **full effort curve of Arm A** and delivers a **cost per completed task lower than Arm C**.
