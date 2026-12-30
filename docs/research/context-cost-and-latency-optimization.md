# Context, Cost, and Latency Optimization in Production

> [!NOTE]
> This document integrates the diagnosis of compute inflation, heterogeneous routing, layered context engineering, *caching*, loop calibration, and asynchronous decoupling originally spread across `estrategia-otimizacao.md`, `guia-de-arquitetura.md`, and `workflow.md`. For topologies, mathematical modeling, and declarative configuration, see [orchestration-architecture-and-workflows.md](orchestration-architecture-and-workflows.md). The inherited citations have not been externally revalidated.

---

## 1. Diagnosis of Compute Inflation and Orchestration Pathologies

The premise that splitting a task among multiple agents saves tokens is refuted by production data and benchmarks.

### Consumption Multipliers and Volume by Complexity

- **Chat → Single Agent → Multi-Agent:** According to Anthropic and OpenAI engineering publications, adding tools to a single agent raises consumption by **~4×** compared with pure chat; moving from a single agent to multi-agent multiplies total tokens by **3× to 10×** (reaching **~15×** relative to direct chat in deep research).
- **Mapping of calls by depth (Anthropic):**
  - *Simple facts:* 1 agent executing **3 to 10** tool calls.
  - *Intermediate comparisons:* 2 to 4 subagents executing **10 to 15** tool calls.
  - *Complex research:* 10+ subagents in parallel with dozens of tools.
- **Variance explained by tokens (BrowseComp):** According to measurements reported for the *BrowseComp* benchmark, absolute token volume explained **80%** of performance variance — reaching **95%** when combined with model class and tool-call volume.
- **Extreme-scale reports:**
  - Parallel *Swarm* searches: **27 million tokens** vs. **6.5 million** with independent agents for the same coverage.
  - Autonomous construction of an operating system in **Google Antigravity** (operational report): **93 subagents**, **15,314 calls**, **>339 million raw input tokens**, and **>2.6 billion total tokens** (including cache reads, outputs, and thinking), at a measured cost of **~$917**.

The inflation stems from three structural factors: duplication of *system prompts*, duplication of tool JSON/YAML schemas, and additional turns for delegation, status, and synthesis.

### Orchestration Pathologies in PARL Training (*Kimi K2.5*)

Studies on *Parallel-Agent Reinforcement Learning* (PARL — where only the orchestrator is trained with staged rewards combining outcome, instantiation bonus, and subagent completion rate, while the auxiliary weights decay to zero and subagents remain frozen) identified two structural failures:

1. **Serial Collapse:** The orchestrator stops decomposing parallel opportunities and executes everything serially in its own context, accumulating unnecessary history.
2. **Spurious Parallelism:** The orchestrator instantiates dozens of subagents for trivial or strongly dependent subtasks, causing initialization and messaging overhead to exceed useful work.

---

## 2. Dynamic Model Routing and Cost Arbitrage

When multiple agents are unavoidable, financial viability depends on **heterogeneous arbitrage**: converting the bulk of input tokens to reduced rates without degrading critical decisions.

### 2.1 Planner-Executor Pattern

```text
       +--------------------------------------------------+
       |  Planner / Orchestrator Model (Top of the Line)  |
       |  (E.g.: Gemini Carbon/Neon, Claude Opus, Astra)  |
       +------------------------+-------------------------+
                                |
                     Generates plan / Re-plans
                                |
                                v
       +--------------------------------------------------+
       |    Repetitive Execution Loop (Lightweight Model) |
       | (e.g. Gemini Hydrogen, Claude Sonnet/Haiku, Terra)|
       +------------------------+-------------------------+
                                |
                      Verification failure
                                |
                                v
                   [ Returns to the Planner ]
```

The frontier planner defines the plan with re-planning triggers and is **barred from reading raw payloads** (extensive logs, HTML, long files); the economical executor drives tools and heavy reads.

**Measured evidence and limits:**

- **Terminal-Bench 4.1 (Google Antigravity — internal measurement):** Pairing `Gemini 4 Carbon` (planning) with `Gemini 4 Hydrogen` (execution) reduced quota consumption by **24%** and execution time by **19%** compared with Carbon solo. `Hydrogen` in isolation reached **57%** success (vs. **18.2%** for `3.8 Flash`).
- **Gemini 4 Neon:** Intelligence Index of **61 points** with a cost per task **32% lower** than `Carbon` in the default profile, acting as an efficient intermediate planner.
- **Rate distribution (Anthropic Managed Agents — internal measurement):** Between **84% and 98%** of all input tokens were billed at the executor's reduced rate, cutting total cost per task by **30% to 33%** in massive document searches and reads (`Opus 5.5 + Sonnet 5.5`).
- **Warning for pure coding:** As detailed in [single-agent-vs-multi-agent-decision.md](single-agent-vs-multi-agent-decision.md) and [subagent-creation-and-contracts.md](subagent-creation-and-contracts.md), using `Haiku 5.5` subagents under `Opus 5.5` on 370 coding tasks reduced cost by 32%, but dropped resolution from **72.1% to 67.9% (-4.2 pp)**, and calls above 100k on Haiku trigger 5× billing.

### 2.2 Operational Cost Rules in the Advisor Strategy

Beyond the architecture described in [advisor-pattern.md](advisor-pattern.md), the operational documentation records two critical cost and quality guards:

1. **Minimum `max_tokens` limit on the Advisor:** Requires a strict minimum of **1,024 tokens** (typical outputs of **400–700 tokens** of text, or **1,400–1,800** with *thinking* enabled). Setting an intermediate hard limit such as **2,048 tokens** can truncate reasoning and reduce useful output by about **7×**.
2. ***Prompt Caching* break-even point:** Since each call to the Advisor resends the history accumulated by the executor, the financial *break-even* of the prefix cache occurs around the **third consultation in the same session**.

### 2.3 Programmatic vs. LLM-Based Routing

Whenever transitions are deterministic, replace LLM decisions with code (ADK 2.0 Workflows / OpenAI Agents SDK — see the example and numbers from the ADK 2.0 case in [orchestration-architecture-and-workflows.md](orchestration-architecture-and-workflows.md) and [blackboard-vs-subagents.md](blackboard-vs-subagents.md)).

---

## 3. Layered Context Architecture and Payload Optimization

### 3.1 Context as a Compiled View (*Tiered Context Architecture*, Google ADK)

Instead of treating prompts as monolithic strings, the context sent in each API call is a **compiled view** extracted from durable sources:

```text
+-------------------------------------------------------------------+
| DURABLE STATE SOURCES                                             |
| (User Sessions | Persistent Memory | Files/Artifacts)             |
+---------------------------------+---------------------------------+
                                  |
                                  v
+-------------------------------------------------------------------+
| COMPILATION PIPELINE                                              |
| (Named Processors -> Compaction Rules -> Filters)                 |
+---------------------------------+---------------------------------+
                                  |
                                  v
+-------------------------------------------------------------------+
| COMPILED WORKING VIEW (Working Context)                           |
| - System guidelines and identity                                  |
| - Lean, filtered history                                          |
| - Selected tools + Artifact URIs/IDs                              |
+-------------------------------------------------------------------+
```

Four distinct layers support this model:

1. **Working Context:** Exact payload of the current call (static instructions, filtered history, active tools, and pointers to artifacts).
2. **Session Log:** Durable, immutable record of all events (`Event objects`: messages, tools, control signals, and exceptions).
3. **Memory:** Long-lived searchable store across sessions (preferences, facts learned via vector/semantic search).
4. **Artifacts:** External storage for bulky or binary payloads (5 MB CSVs, PDFs, images, build logs, 50k-token transcripts). The agent references them by ID (`artifact_id: "analytics_q3_v1"`) and manipulates them via code, **forbidding *context dumping***. In enterprise integrations cited in the guides, passing references instead of raw payloads reduced typical turns from **150,000 to <2,000 tokens (-98.7%)**.

### 3.2 Dynamic Token Optimization Mechanisms

- **Deferred Loading (*Tool Search* / `default_deferred: true`):** In environments with dozens/hundreds of tools (e.g. MCP servers), send only name and summary; the full JSON schema enters on demand when the agent searches for and selects the tool.
- ***Tool Slimming* and Per-Turn Restriction:** Trimming descriptions and optional parameters in JSON schemas, combined with explicit per-turn blocking (`tool_choice.allowed_tools`) to reduce the model's search surface.
- ***Context Editing & Compaction*:** Automatic purging of already-consumed obsolete tool results and automatic summarization upon crossing a `compaction threshold` (e.g. a limit at 90,000 tokens before the 100k pricing tier).
- **Programmatic Tool Execution (*Programmatic Tool Calling* / MCP Sandbox):** The model writes Python scripts in a sandbox to query APIs/MCPs, filter, and aggregate locally, returning only the final result to the context. In agentic search benchmarks cited by Anthropic (*Code execution with MCP*), it reduced input tokens by **up to 24%** while raising the success rate.

### 3.3 Maximizing *Prompt Caching*

*Prompt caching* operates by **exact byte match (*byte-exact prefix match*)** from the start of the request. In well-structured sessions, it produces an **83% to 86%** reduction in input costs and cache read rates of **89% to 93%** (with typical retention windows of **5 minutes** or **1 hour**).

**Mandatory payload ordering:**

```text
[ REQUEST START: STABLE AND CACHEABLE PREFIX ]
1. Fixed Tool Schemas (JSON Schemas)
2. Durable System Instructions (System Prompt / static AGENTS.md)
3. Policy Guidelines and Business Rules
   [ CACHE BREAKPOINT ]
4. Accumulated Message History in Order
5. Dynamic Data of the Current Task (Status, timestamps only at the end)
[ REQUEST END ]
```

**Three causes of accidental cache breakage:**

1. Injecting timestamps, status, or dynamic variables at the top or middle of the *system prompt* (for a measured impact of $0.59 → $4.24, see [structuring-agents-md.md](structuring-agents-md.md)).
2. Changing request parameters mid-session (`thinking effort` or temperature).
3. Adding, removing, or reordering tool definitions during the session (updates must go as dynamic messages at the end of the stack).

---

## 4. Agentic Loop Calibration and Asynchronous Decoupling

### 4.1 Generation Parameters and Concise-Response Contracts

- **`reasoning_effort` calibration:** Use low effort for triage, routing, and simple structured tasks; reserve medium/high for architectural decisions, complex refactorings, and security checks.
- **Explicit disabling (`off_effort = "none"`):** In models with thinking enabled by default (e.g. xAI Grok or Kimi Code CLI profiles), setting `off_effort = "none"` explicitly in repetitive or deterministic steps avoids involuntary spending of reasoning tokens.
- **Conciseness contracts:** Configure `text.verbosity = "low"`, explicit `max_tokens` ceilings, and instructions forbidding leakage of internal drafts, raw logs, or full policy texts into the user response.

### 4.2 Separating Synchronous and Asynchronous Flows

Routines that do not affect the immediate user response should leave the synchronous critical path for background tasks or **Batch / Flex APIs** (reduced pricing):

```text
                           [ User Request ]
                                   |
                                   v
                +------------------------------------+
                |  Synchronous Flow (Critical Path)  |
                |  - Triage                          |
                |  - Direct Tool Execution           |
                |  - Concise Response                |
                +------------------+-----------------+
                                   |
                                   v
                         [ Response to Client ]
                                   |
               +-------------------+-------------------+
               | (Asynchronous Decoupling / Background)
               v                                       v
+---------------------------+           +---------------------------+
| Background Tasks          |           | Batch Processing          |
| - Compliance Auditing     |           | (Batch / Flex API)        |
| - Quality Validation      |           | - Metrics Generation      |
| - Classification/Tags     |           | - Memory Update           |
+---------------------------+           +---------------------------+
```

---

## 5. Observability and Practical Optimization Roadmap (4 Steps)

### Five Primary Production Indicators

1. **Cost per Verified Resolution ($ USD):** Total sum of input, output, reasoning, cache, and subagents divided **only** by the tasks approved by deterministic criteria.
2. **p50 / p95 Turn Latency (TTFT and total time):** Data from the *Anthropic Managed Agents* platform recorded a TTFT (*Time to First Token*) reduction of **up to 60% at the p50 percentile** and **more than 90% at p95** after infrastructure and context optimizations.
3. **Extra Tool Call Rate:** Average of redundant invocations before resolution (measures prompt/schema verbosity).
4. **Policy Compliance Accuracy:** Percentage approved by deterministic verifiers and strict-schema judges.
5. **Cache Read Rate:** Ratio of `cache_read_input_tokens` to total input (operational target of **84% to 94%** per [structuring-agents-md.md](structuring-agents-md.md)).

### 4-Step Optimization Roadmap

```text
+-----------------------------------------------------------------------------------+
| STEP 1: Baseline and Prompt Cleanup                                               |
| - Implement a deterministic evaluation suite (Evals).                             |
| - Apply concise-response contracts (text.verbosity="low", token caps).            |
| - Reorder payloads (schemas -> system -> history -> dynamic) for Cache.           |
+-----------------------------------------+-----------------------------------------+
                                          |
                                          v
+-----------------------------------------------------------------------------------+
| STEP 2: Payload Control and Reduction                                             |
| - Simplify schemas (Tool Slimming) and apply tool_choice.allowed_tools.           |
| - Externalize large artifacts (forbid context dumping).                           |
| - Enable deferred loading (Tool Search / default_deferred) and MCP sandbox.       |
+-----------------------------------------+-----------------------------------------+
                                          |
                                          v
+-----------------------------------------------------------------------------------+
| STEP 3: Routing and Effort Calibration                                            |
| - Evaluate Planner-Executor or Advisor (A/B/C Test) only where proven.            |
| - Calibrate reasoning_effort and off_effort="none" per step.                      |
| - Replace predictable dynamic handoffs with code (ADK / Agents SDK).              |
+-----------------------------------------+-----------------------------------------+
                                          |
                                          v
+-----------------------------------------------------------------------------------+
| STEP 4: Asynchronous Decoupling and Circuit Breakers                              |
| - Move QA, auditing, tags, and memory to Background / Batch APIs.                 |
| - Configure circuit breakers (session_budget, max_turns, tripwires).              |
| - Monitor Cost per Verified Resolution and cache rate on a single dashboard.      |
+-----------------------------------------------------------------------------------+
```
