# Architectural Decision: Single Agent vs. Multi-Agent Systems and the Sequential Penalty

> [!NOTE]
> This document consolidates academic evidence and vendor reports inherited from the original research notes. Numbers and thresholds apply strictly to the scope and boundary conditions cited in each study; the inherited references have not been externally revalidated.

The official guidelines from Anthropic (*Building Effective Agents*, *Building Multi-Agent Systems*), OpenAI (*A Practical Guide to Building Agents*, *Responses Multi-Agent Guide*), and Google converge on the principle of **Single Agent First**: the simplest baseline must be exhausted and measured before decomposing the flow into subagents.

For implementation details, see also [subagent-creation-and-contracts.md](subagent-creation-and-contracts.md), [blackboard-vs-subagents.md](blackboard-vs-subagents.md), [advisor-pattern.md](advisor-pattern.md), and [context-cost-and-latency-optimization.md](context-cost-and-latency-optimization.md).

---

## 1. Mandatory Baseline in the Single Agent

Before introducing multiple agents, four optimizations in the single-agent loop (SAS — *Single-Agent System*, typically in a ReAct cycle) must be implemented and measured:

1. **Deterministic Workflows in Code:** When the sequence of steps, business rules, or routing are predictable, use traditional code or explicit graphs (e.g. *prompt chaining* and routing in Python/SDK) instead of autonomous LLM deliberation (see [orchestration-architecture-and-workflows.md](orchestration-architecture-and-workflows.md)).
2. **Context Engineering and *Prompt Caching*:** Structure static prefixes (system instructions and tool schemas) for cache reuse. According to Anthropic documentation (*Optimizing for Cost and Intelligence*), *prompt caching* reduces context resend costs by **83% to 86%** (factors of **4.8× to 7.2×**) without loss of quality.
3. **Reasoning Effort Adjustment (*Thinking Levels*):** Calibrate the effort level (`low`, `medium`, `high`) of the main model before creating cheaper subagents. In Anthropic's internal measurements, adjusting the reasoning effort of a strong model produced the same cost/accuracy trade-off as orchestrating weaker subagents, without multi-agent overhead.
4. **Progressive Disclosure of Tools (*Tool Search* and *Skills*):** To avoid overloading the prompt with dozens of tools, load full definitions only on demand via tool search and modular Markdown manuals (*skills*). According to Anthropic engineering reports (*When to fold subagents into your main agent loop*), this practice reduced initial tool token consumption by **up to 85%** (and more than 80% of the system prompt in Claude Code).

---

## 2. Technical Criteria: When the Single Agent Is Superior

Controlled empirical evidence and vendor documentation identify five conditions in which subagents degrade accuracy, raise cost, and increase latency.

### A. Strict Sequential Reasoning and the *Sequential Penalty*

The **sequential penalty** occurs when a multi-agent architecture (orchestrator with subagents, swarm, or peer debate) is applied to tasks whose steps have **strict causal dependency and mandatory temporal chaining**.

**Boundary conditions under which the penalty manifests:**

1. **Transitive State Dependency ($N+1$ depends on $N$):** The literal result of the previous step changes the premises of the next step (e.g. multi-step planning, package dependency resolution, debugging failing tests).
2. **Artificial Decomposition of Monolithic Tasks:** Slicing a linear operation into watertight roles (e.g. reader subagent → inspector subagent → editor subagent).
3. **Fixed Compute Budget (*Token Budget*):** With equivalent total resources, the inter-agent protocol drains tokens that should fund substantive reasoning.

**Comparison of execution traces:**

- **Single Agent (continuous loop):** Turn 1 executes the tool and reads the raw observation; Turn 2 evaluates the literal return in the same context and acts; Turn 3 concludes.
- **Subagent System (sequential penalty):** The orchestrator generates subtasks; Subagent 1 summarizes its finding in natural language (discarding technical details); the orchestrator interprets the synthesis with lossy compression (*information bottleneck* / "telephone game") and writes a new briefing; Subagent 2 acts on a stale perception of the environment and errs or hallucinates.

**Controlled evidence (Academic benchmark — Google Research, Google DeepMind, and MIT, `arXiv 2512.08296v3`):**

*Scope:* Standardized evaluation of 260 experimental configurations across 6 agentic benchmarks with OpenAI, Google, and Anthropic models, equalizing tools, prompts, and compute budget.

- In the sequential planning benchmark **PlanCraft** (100 Minecraft *crafting* tasks with strict inventory and recipe dependencies), all multi-agent topologies collapsed against the single agent (**-39% to -70%** relative degradation):
  - **Single Agent (SAS):** **56.8%** mean accuracy (baseline).
  - **Hybrid MAS:** **34.6%** (**-39.1%** relative).
  - **Decentralized MAS (debate/consensus):** **33.2%** (**-41.5%** relative).
  - **Centralized MAS (Orchestrator + Workers):** **28.2%** (**-50.3%** relative).
  - **Independent MAS (no central coordination):** **17.0%** (**-70.0%** relative).
- **Domain contrast:** In the parallelizable financial task **Finance Agent**, the centralized architecture outperformed SAS by **+80.8%**, showing that the penalty stems from the sequential structure of the task.
- **Formal mechanism:** Information Gain ($\Delta I$, via Bayesian posterior variance reduction) had a high correlation with performance on *Finance Agent* ($r = 0.71, p < 0.001$), but collapsed to **$r = 0.18, p = 0.22$** (not statistically significant) on *PlanCraft*. The domain complexity index of *PlanCraft* was $D = 0.419$, above the estimated critical threshold ($D \approx 0.40$) for multi-agent viability.

**Aligned vendor recommendations:**

- **Anthropic (*Building Multi-Agent Systems* and *When to Fold Subagents*):** Splitting sequential phases of the same work (Planner → Implementer → Tester → Reviewer) or tightly coupled components makes subagents spend more tokens on coordination than on execution. The recommendation is to *fold* these roles back into the single agent with *skills*.
- **Anthropic (*Optimizing for Cost and Intelligence* — internal measurement):** In dependent chains that fit within one context window, running the single model at calibrated effort outperformed orchestrated setups in all measured cases, at a fraction of the cost.
- **OpenAI (*Responses Multi-Agent Guide* and *Agents API Multi-Agent Guide*):** Recommends keeping ordered chains of reasoning, dependent steps, and small tasks in the main agent.

### B. Tasks with Mutable Shared State

In concurrent edits to the same file, changes to the same table, or navigation through mutable global state, parallel subagents suffer race conditions. In an Anthropic experiment (*Components of Agent Memory*), multiple agents writing simultaneously to the same table caused destructive overwrites and loss of facts (see [blackboard-vs-subagents.md](blackboard-vs-subagents.md)). The single agent serializes mutations naturally.

### C. *Capability Ceiling* at ~45%

In the regression over the 260 configurations of the Google Research/MIT study (`arXiv 2512.08296v3`, cluster-robust inference), the coefficient $\beta = -0.236$ ($p = 0.004$) indicates that, when the single agent's baseline performance ($P_{\text{SA}}$) exceeds approximately **45% accuracy**, adding multiple agents tends to generate diminishing or negative returns.

On **SWE-bench Verified** (software engineering, where SAS reached **52.2%** in the study), the multi-agent variants degraded against the single agent: Centralized (**-3.1%**), Decentralized (**-5.4%**), and Independent (**-14.9%**).

### D. High Tool Volume (*Tool-Coordination Trade-off*)

The same study (`arXiv 2512.08296v3`) reported a negative interaction between context efficiency and number of tools ($\beta_{\hat{E}_c \times T} = -0.096, p = 0.002$): tool-rich environments (e.g. 16 tools in enterprise flows) penalize multi-agent systems, while the single agent preserves unified visibility of calls and returns.

### E. Short, Bounded, or Low-Added-Value Tasks

For one-off queries, simple triage, or tasks resolved in 1 to 5 turns, the fixed overhead of initializing subagents (system prompts, delegation, and synthesis) outweighs any potential gain.

---

## 3. Behavior of the Four Architectural Metrics

| Metric | Single Agent (SAS) | Multi-Agent / Subagents (MAS) | Technical Scope and Sources |
| :--- | :--- | :--- | :--- |
| **(a) Total Tokens** | Minimum baseline (0% overhead) | Increase of **+58% to +515%** (or **3× to 10×** SAS) | Table 5 of `arXiv 2512.08296v3`: Independent **+58%**, Decentralized **+263%**, Centralized **+285%**, Hybrid **+515%**. Anthropic guidelines indicate typical consumption of **3× to 10×** vs. SAS (and up to **15×** vs. simple chat). |
| **(b) Main Agent Context** | Cumulative (risk of *context rot*) | Protected and lean | Subagents consume logs/reads in an ephemeral window and return only the synthesis. **Subagents isolate the lead's context, but inflate total tokens.** |
| **(c) Dollar Cost** | Lower and predictable in most cases | Higher, unless arbitrage is proven | In homogeneous setups (same model), cost always rises. Heterogeneous setups (expensive planner + cheap executor) reduce cost only when there is massive raw reading and the rate discount outweighs token inflation (and they may lose accuracy in code). |
| **(d) Latency** | Faster on sequential and short tasks | Slower on sequential chains (**2×–3×**); faster only under massive parallelism | In enterprise tests cited by Anthropic (*When to Fold Subagents*), collapsing subagents back into the main agent sped up execution by **~2×**. In decoupled parallel web research, *Kimi Swarm* reported a speedup of **3× to 4.5×**. |

---

## 4. Comparative Summary of Benchmarks and Measurements

| Metric / Benchmark | Single Agent (SAS) | Multi-Agent / Subagents | Source and Evidence Type | Scope and Limits |
| :--- | :--- | :--- | :--- | :--- |
| **Sequential Planning** (*PlanCraft*) | **56.8%** accuracy | **-39.1% to -70.0%** (Centralized: 28.2%) | **Google Research / DeepMind / MIT** (`arXiv 2512.08296v3`) — *Controlled academic benchmark* | 100 tasks; standardized OpenAI, Google, and Anthropic models; demonstrates the sequential penalty. |
| **Software Engineering** (*SWE-bench Verified*) | **52.2%** resolution | Centralized **-3.1%**; Decentralized **-5.4%**; Independent **-14.9%** | **Google Research / DeepMind / MIT** (`arXiv 2512.08296v3`) — *Controlled academic benchmark* | With $P_{\text{SA}} > 45\%$, coordination degraded resolution and raised token cost. |
| **Efficiency per 1,000 Tokens** | **67.7 successes/1k tokens** (7.2 turns) | Centralized **21.5** (27.7 turns); Hybrid **13.6** (44.3 turns) | **Google Research / DeepMind / MIT** (`arXiv 2512.08296v3`, Table 5) — *Controlled academic benchmark* | SAS was **3.1×** more efficient per token than Centralized and **5×** more than Hybrid. |
| **Error Amplification** (*Trace Error Amplification*) | **1.0×** (baseline) | Centralized **4.4×**; Decentralized **7.8×**; Independent **17.2×** | **Google Research / DeepMind / MIT** (`arXiv 2512.08296v3`) — *Controlled academic benchmark* | Without an orchestrator acting as a validation gate, tool errors propagate through the tree. |
| **Haiku Subagents in Code** | Opus 5.5 solo (medium effort) | Opus 5.5 + Haiku 5.5 subagents: **-32% cost, -4.2 pp accuracy** (72.1% → 67.9%) | **Anthropic** (*Optimizing for Cost and Intelligence*, Ref. 29) — *Vendor internal measurement* | 370 repository tasks on Claude Managed Agents; lowering the effort of Opus solo would reach an equivalent tradeoff without subagents. |
| **Massive Research** (*Internal Research Eval*) | Opus 4 solo | Opus 4 (Lead) + Sonnet 4 (Subagents): **+90.2%** | **Anthropic** (*Multi-Agent Research System*) — *Vendor internal measurement* | Highly parallelizable *breadth-first* research (S&P 500 directors); consumed **~15×** more tokens than a chat. |
| **Root Cause Analysis** (*SwarmBench RCA*) | **Score 3.11** (equalized by dollar) | **Score 2.00** (Agent Swarm) | **SwarmBench** (Chinese Academy of Sciences, `arXiv 2608.30661`) — *Independent academic benchmark* | Dynamic swarm consumed budget debating redundant hypotheses in interactive investigation. |

---

## 5. Orchestration Failure Modes and Verification Criteria

Staying with the single agent prevents six documented failure modes in multi-agent orchestration:

1. **Information Bottleneck (*The Telephone Game*):** Compressing findings into inter-agent summaries discards critical details (relative paths, error flags, compiler output), making the next agent decide blindly.
2. **Proliferation and *Frankenprompts* (*Subagent Sprawl*):** A reflection of Conway's Law: multiple niche subagents with conflicting instructions, no single owner of the prompt, and no strict control of tools.
3. **Overly Localized Evaluations (*Unvetted Local Evals*):** Subagents approved in isolated unit tests fail at end-to-end integration under the orchestrator.
4. **Role and Attribution Hallucination (*Narrative Casting*):** Upon receiving another agent's history as `assistant` messages, the subagent may hallucinate that it performed someone else's actions or assume wrong premises about mutations already applied.
5. **Non-Convergent Oscillatory Cycles:** The orchestrator alternates corrections between Subagent A and Subagent B without a unified global view, consuming the turn budget without converging.
6. **Serial Latency Overhead:** In dependent chains, total time adds up initializations, sequential inferences, and round-trips.

### Architectural Audit Protocol

- **Decomposability Test:** Check whether the subtasks are strictly concurrent. If the input of $B$ necessarily depends on the output of $A$, keep it in the single agent.
- **Per-Token Efficiency Metric ($E_c$):** Compare successes per 1,000 tokens against the SAS baseline (reference: 67.7 vs. 21.5 in the study `arXiv 2512.08296v3`).
- **Regrouping A/B Test (*Folding Test*):** Incorporate the subagents' tools and instructions as *skills* in the main loop. If accuracy holds or rises and latency drops (as in the cases reported by Anthropic of up to 2× more speed), eliminate the subagents.

---

## 6. Decision Matrix

| Diagnostic Question | Recommended Decision | Further Reference |
| :--- | :--- | :--- |
| Do the steps depend directly on the output of the previous step? | **Single Agent** (avoids the sequential penalty of -39% to -70% on *PlanCraft*). | — |
| Does the task concurrently edit or write the same file or resource? | **Single Agent** (or strict isolation via `git worktree` / single writer). | [subagent-creation-and-contracts.md](subagent-creation-and-contracts.md) |
| Does single-agent accuracy already exceed ~45% on the task? | **Keep the Single Agent** (capability saturation observed in `arXiv 2512.08296v3`). | — |
| Does the agent handle more than 20 tools? | **First *Tool Search* and *Skills* in the Single Agent**; split only if there is an unsolvable policy conflict. | [context-cost-and-latency-optimization.md](context-cost-and-latency-optimization.md) |
| Does the economical executor get stuck on one-off decisions within a sequential flow? | **Evaluate the Advisor Pattern** (A/B/C test) before slicing into subagents. | [advisor-pattern.md](advisor-pattern.md) |
| Are there hundreds of independent sources/files to scan in parallel (>1,000 raw tokens per branch)? | **Specialist Subagents (*Hub-and-Spoke*)** to isolate context and reduce wall-clock latency. | [subagent-creation-and-contracts.md](subagent-creation-and-contracts.md) |
| Do the agents need to share cross-findings in real time without a lead bottleneck? | **Shared Blackboard (*Blackboard / Swarm*)** with hard exit conditions and isolated writers. | [blackboard-vs-subagents.md](blackboard-vs-subagents.md) |
