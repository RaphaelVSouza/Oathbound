# Agent Architecture: Shared Blackboard vs. Subagents

> [!NOTE]
> The references below and the figures presented are inherited from the original note `docs/researches/blackboard-vs-subagents.md` (not externally revalidated). For the prior criteria for staying with a single agent and details of the sequential penalty, see [single-agent-vs-multi-agent-decision.md](single-agent-vs-multi-agent-decision.md).

## Inherited References

- **Google Cloud / Antigravity:**
  - `https://medium.com/@google-cloud/building-better-llm-agents-with-google-antigravity-75b88b504732`
  - `https://medium.com/@google-cloud/balancing-speed-and-intelligence-in-agentic-ai-f7492cf0ebf0`
- **Anthropic:**
  - `https://engineering.anthropic.com/2026/11/18/components-of-agent-memory/`
- **Academic:**
  - `https://arxiv.org/abs/2512.08296` (Google Research / DeepMind / MIT)
  - `https://arxiv.org/abs/2608.30661` (SwarmBench, Chinese Academy of Sciences)

---

## 1. Mandatory Baseline Before Choosing a Multi-Agent Topology

Before choosing between hierarchical subagents or a shared blackboard (*blackboard / shared state*), the architecture should exhaust the optimized single agent ([single-agent-vs-multi-agent-decision.md](single-agent-vs-multi-agent-decision.md)):

1. **Single agent with *Prompt Caching*:** Cached static prefixes reduce resend costs by **83% to 86%** (Anthropic measurement).
2. **Deterministic workflows in code:** When the sequence and transition rules are predictable, code/graphs outperform LLM orchestration. In the internal **ADK 2.0** case study (Google Developers, Gemini 3.5 Flash model), deterministic routing in code reduced consumption from **5,152 to 2,265 tokens (~50%)** and latency from **7.2 s to 5.7 s (~20%)**.
3. **Progressive disclosure (*Tool Search* and *Skills*):** Reduces the initial system prompt by more than **80%** without requiring multiple agents (Anthropic report on Claude Code).

Multiple agents are only justified in the face of physical context saturation (*context rot*), irreconcilable policy conflict or massive parallelism across orthogonal domains.

---

## 2. Topological Distinction: Subagents (*Hub-and-Spoke*) vs. Shared Blackboard

```text
Subagent Pattern (Hierarchical / Hub-and-Spoke):
        [Central Orchestrator]
         ▲ │              ▲ │
 Condensed │ Private      │ │ Private
 report    │ subtask      │ │ subtask
         │ ▼              │ ▼
    [Subagent 1]     [Subagent 2] (Isolated contexts, no lateral communication)

Shared Blackboard Pattern (Blackboard / Shared State / Swarm):
    [Agent A] ──(Reads / Writes)──┐
                                  ▼
                      [  SHARED BLACKBOARD  ]
                      (State, Diffs, Findings)
                                  ▲
    [Agent B] ──(Reads / Writes)──┘
    (Communication via @name mentions; findings are public and immediate)
```

- **Specialist Subagents (*Orchestrator-Subagent / Hub-and-Spoke*):** A strictly hierarchical topology. The orchestrator decomposes, dispatches ephemeral instances in clean windows and receives only condensed summaries. Subagents do not communicate laterally; the orchestrator concentrates synthesis and control flow (see [subagent-creation-and-contracts.md](subagent-creation-and-contracts.md)).
- **Shared Blackboard (*Shared State / Blackboard / Swarm*):** A decentralized or peer-collaborative topology. It removes the orchestrator as a mandatory data intermediary: agents read from and write to a common persistent repository (document, table, Git *worktree* or message board with `@name` mentions), exposing findings immediately to all peers.

---

## 3. When to Adopt the Shared Blackboard Instead of Subagents

1. **Real-Time Cross-Pollination:** In multidisciplinary investigations or root cause analysis, a clue discovered by one specialist (e.g.: a corporate ownership link discovered by a patent specialist) is immediately visible on the board to the next agent (e.g.: financial markets) without waiting for the orchestrator's synthesis cycle.
2. **Elimination of the Leader Information Bottleneck (*Lead Bottleneck*):** Avoids the "telephone game" when there is a large volume of raw intermediate evidence that several specialists need to inspect directly.
3. **Implementation Teams with Continuous Verification (*Swarm* with Verifiers):** In broad refactorings across multiple independent packages. In **Google Antigravity** (`/swarm`), the recommendation is to pair **1 adversarial verifier for every 2 to 4 workers**: the worker posts the *diff* on the board and the verifier runs the integration suite, replying directly in the thread, without consuming orchestrator turns.
4. **Resilience to Single Point of Failure (SPOF):** In long collaborative research sessions, the failure or looping of an individual agent on the shared blackboard does not necessarily interrupt the other readers/writers (unlike a crash of the central orchestrator).

---

## 4. Direct Comparison on the Four Architectural Metrics

| Metric | Hierarchical Subagents (*Centralized*) | Shared Blackboard (*Decentralized / Swarm*) | Technical Grounding and Sources |
| :--- | :--- | :--- | :--- |
| **(a) Total Tokens** | Substantial increase (**+285%** vs. SAS) | Consumption explosion (**+263% to +515%** vs. SAS) | Each post on the board is read by multiple participants. In the study `arXiv 2512.08296v3` (Table 5), the increase over SAS was **+263%** (decentralized) and **+515%** (hybrid). **The shared blackboard never saves total tokens.** |
| **(b) Main Agent Context** | Protected and lean (receives short summaries) | Decentralized or nonexistent | Without a leader filtering messages, the agents themselves need to filter the board; attaching the whole board to the prompt causes *context stuffing*. |
| **(c) Dollar Cost** | Controllable via model arbitrage | High and volatile (generally greater than hierarchical) | Downgrading peers' capability degrades consensus in the debate. In the **Google Antigravity** operational report (building an OS with agents in a team), **>2.6 billion total tokens** were consumed (~**$917** in API). |
| **(d) Latency** | Dictated by the slowest worker (*critical path*) in parallel | Bottleneck in convergence time and debate rounds | Depends on how many rounds the agents take to stop refining and reach a termination criterion. |

---

## 5. Empirical Evidence by Study Type

### A. Controlled Study by Google Research / DeepMind / MIT (`arXiv 2512.08296v3`)

*Type:* Standardized academic benchmark (260 configurations; OpenAI, Google, Anthropic).

1. **Parallelizable tasks (*Finance Agent*):** Centralized outperformed SAS by **+80.8%** (0.740 vs. 0.280 on Gemini); Decentralized (blackboard/debate) outperformed SAS by **+75.0%**.
2. **Sequential tasks (*PlanCraft*):** Centralized fell **-50.3%** and Decentralized fell **-41.5%** (33.2% vs. 56.8% SAS). Both suffered the sequential penalty, with non-significant information gain ($r = 0.18, p = 0.22$).
3. **Error Amplification Rate:**
   - **SAS (Single Agent):** 1.0× (baseline)
   - **Centralized (with orchestrator):** **4.4×**
   - **Decentralized (leaderless blackboard):** **7.8×**
   - **Independent (no communication):** **17.2×**
   - *Diagnosis:* The central orchestrator works as a validation gate; without it, errors posted on the blackboard contaminate peers at almost double the rate (7.8× vs. 4.4×).

### B. SwarmBench (`arXiv 2608.30661` — Chinese Academy of Sciences)

*Type:* Independent academic benchmark for swarms and dynamic blackboards.

- In root cause analysis (*Root Cause Analysis* / RCA) equalized by dollar cost, the swarm on a dynamic blackboard scored **2.00** against the single agent's **3.11** (agents consumed budget debating redundant hypotheses).

### C. Shared Memory Experiments (Anthropic Engineering, *Components of Agent Memory*, Nov 2026)

*Type:* Vendor internal experiment (Lance Martin).

- Multiple agents writing simultaneously to a common table caused destructive overwriting and loss of facts. Consistency was only achieved by enforcing **a single writer per page/file** (retention rose from **41/57 to 57/57 facts**) and consolidating asynchronously.

---

## 6. Shared Blackboard Failure Modes and *Harness* Mitigations

1. **Non-Converging Reactive Loops (*Chatter Cascades*):** Agents A, B and C mutually critique and revise responses without ending.
   - *Verification:* Hard exit conditions in the *harness* (cap of 2 to 3 comment rounds on the board, maximum financial budget per session and a dedicated termination judge agent).
2. **Destructive Overwriting and Race Conditions:** Two agents edit the same file or record simultaneously.
   - *Verification:* Strict write isolation via a temporary `git worktree` per worker (the pattern in Google Antigravity `/swarm` and Kimi Code), integrating into the main branch only after validation.
3. **Context Saturation by Notification (*Context Bloat*):** Injecting the whole board into every agent's prompt at every turn blows up the window quickly.
   - *Verification:* Selective wake-up via mentions (`@name` or `@group`). In Antigravity's `/swarm`, idle members stay in a `waiting` state at zero cost until they are mentioned.

---

## 7. Decision Matrix

| Scenario | Recommended Architecture |
| :--- | :--- |
| Steps with strict sequential dependency | **Single Agent** ([single-agent-vs-multi-agent-decision.md](single-agent-vs-multi-agent-decision.md)). |
| Independent subtasks with simple final consolidation | **Specialist Subagents (*Hub-and-Spoke*)** (contains error amplification at 4.4× vs. 7.8× and protects the leader's context). |
| Open-ended investigation with real-time cross-cutting clues between peers | **Shared Blackboard (*Blackboard / Swarm*)** with a cap on rounds and selective wake-up. |
| Large-scale parallel code editing | **Shared Blackboard with Adversarial Verifiers** (1 verifier : 2–4 executors) and isolated `git worktree`s. |
