# Orchestration Architecture, Topologies and Workflows

> [!NOTE]
> This document brings together the structural, mathematical, declarative and governance dimensions originally spread across `guia-de-arquitetura.md`, `workflow.md` and `estrategia-otimizacao.md`. Detailed baseline and sequential penalty criteria are in [single-agent-vs-multi-agent-decision.md](single-agent-vs-multi-agent-decision.md); details on token savings, *caching* and operational calibration are in [context-cost-and-latency-optimization.md](context-cost-and-latency-optimization.md). The inherited references were not externally revalidated.

---

## 1. Task-Architecture Alignment and Scaling Modeling

The performance variation of an agentic system does not stem from the number of agents, but from the alignment between the control topology and the task's dependency structure. In the controlled study by Google Research, DeepMind and MIT (`arXiv 2512.08296`), changing only the orchestration topology produced variations from a **+80.8% relative gain** (parallel exploration) to **-70.0% degradation** (rigid sequential planning).

```text
      +80.8% |                   [Navigation / High-Entropy Search]
             |                   * Substantial gains from parallelism
Relative
Performance  |--------- BASELINE (Calibrated Single Agent) ---------
             |
             |                   * Loss from token fragmentation
      -70.0% | [Rigid Sequential Planning]
             +-------------------------------------------------------
                               Task Structure
```

- **State divergence and parallel search:** In sequential tasks with multiple agents, the study recorded divergence of internal states (only **34% overlap** in world view after 10 interactions) due to fragmentation of the token budget. In high-entropy parallel exploration (dynamic web navigation and distributed research), multi-agent systems recorded gains of **+9.2% to +80.8%**.

### Behavior by Model Family (`arXiv 2512.08296`)

| Evaluated Family | Models Tested in the Study | Behavior Under Multi-Agent Coordination |
| :--- | :--- | :--- |
| **OpenAI** | `GPT-5-nano`, `GPT-5-mini`, `GPT-5` | Consistent gains in centralized and hybrid topologies; withstands greater inter-agent communication intensity. |
| **Google** | `Gemini-2.0 Flash`, `Gemini-2.5 Flash`, `Gemini-2.5 Pro` | Marginal gain with an efficiency plateau under light coordination; more agents do not bring proportional gain. |
| **Anthropic** | `Claude Sonnet 3.7`, `Claude Sonnet 4`, `Claude Sonnet 4.5` | Greater sensitivity to coordination overhead; at high conceptual complexity, a standalone frontier model often outperforms multi-agent arrangements. |

### Topological Fit

| Topology | Control Mechanism | Ideal Use Case | Main Bottleneck / Risk |
| :--- | :--- | :--- | :--- |
| **Single Agent (SAS)** | Continuous ReAct loop + calibrated *effort* | Sequential planning, linear logic, contextualized code editing | Context window limit and tool saturation |
| **Deterministic Graph** | Explicit code / state machine | CI/CD pipelines, predictable triage, approval flows | Rigidity in the face of open ambiguities |
| **Orchestrator-Subagents** | Orchestrator LLM via tools | High-entropy parallel research, exploration of independent files | Coordination overhead and prefix duplication |
| **Generator-Verifier** | Separation of creation vs. black box | Critical code, deliverables with objective validation criteria | Superficial verifiers ("early victory") |
| **Swarm / Shared Blackboard** | Asynchronous messaging / common state | Partitioned codebase migration, investigation with cross-cutting clues | Token explosion, asynchrony and write conflicts |
| **Message Bus** | Asynchronous reactive events | Alert triage and pipelines with decoupled stages | Infrastructure complexity |

### Quantitative Scaling Formulation (`arXiv 2512.08296`)

To measure whether a workflow actually parallelizes operations, the **Parallelism Gain** is calculated:

$$\text{Parallelism Gain} = \frac{T_{\text{model}} + T_{\text{tool}}}{T_{\text{wall}}}$$

Where $T_{\text{model}}$ is the accumulated latency of all LLM calls, $T_{\text{tool}}$ is the accumulated latency of the tools and $T_{\text{wall}}$ is the actual wall-clock time. Values close to **1** indicate purely serial execution (paying coordination overhead with no time gain).

The predictive behavior of performance $P$ in the study is described by the 20-term scaling equation:

$$P = \beta_0 + \beta_1(I - \bar{I}) + \beta_2(I - \bar{I})^2 + \beta_3 \log(1 + T) + \beta_4 \log(1 + n_a) + \beta_5 \log(1 + O_{\%}) + \beta_6 c + \beta_7 R + \beta_8 E_c + \beta_9 \log(1 + A_{\text{trace}}) + \beta_{10} P_{\text{SA}} + \beta_{11}(I \times E_c) + \beta_{12}(A_{\text{trace}} \times P_{\text{SA}}) + \beta_{13}(O_{\%} \times T) + \beta_{14}(R \times n_a) + \beta_{15}(c \times I) + \beta_{16}(E_c \times T) + \beta_{17}(P_{\text{SA}} \times \log(1 + n_a)) + \beta_{18}(I \times \log(1 + T)) + \beta_{19}(A_{\text{trace}} \times T) + \varepsilon$$

Where $I$ is the model intelligence index, $T$ the number of tools, $n_a$ the number of agents, $O_{\%}$ the coordination surcharge, $c$ the task complexity, $R$ the reasoning capability, $E_c$ the context efficiency, $A_{\text{trace}}$ the length of the action history, $P_{\text{SA}}$ the single agent's baseline performance and $\varepsilon$ the residual term.

---

## 2. Programmatic Orchestration vs. LLM-Driven Orchestration

### Programmatic Orchestration (ADK 2.0, OpenAI Agents SDK, `/run-workflow`)

The control flow (`if/else`, loops, `asyncio.gather`, schema validation and error handling) is written in deterministic code; the LLM acts only at the leaf cognitive nodes. This eliminates routing hallucinations, infinite decision loops and tokens spent deciding the next step.

```python
# Example of Programmatic Orchestration (ADK 2.0 pattern / Workflow in Code)
def run_deterministic_workflow(user_request: str):
    # Step 1: Triage via a lightweight model with structured output
    triage = call_llm_structured(model="flash", prompt=user_request, schema=TriageSchema)

    if triage.needs_human_approval:
        return trigger_hitl_checkpoint(triage)

    # Step 2: Programmatic parallel execution in code (no LLM decision-maker in routing)
    results = parallel_execute([
        lambda: worker_agent_a.run(triage.task_a),
        lambda: worker_agent_b.run(triage.task_b)
    ])

    # Step 3: Conditional verification in code
    if any(res.status == "error" for res in results):
        return fallback_agent.run(results)

    return synthesizer_agent.run(results)
```

### Hybrid Workflows in Software Engineering (ADK 2.0 and Antigravity `/run-workflow`)

They combine **deterministic nodes** (cloning, dependency installation, discovery of changed files, linters) with **cognitive nodes** (root cause, refactoring) in three practical patterns:

1. **Parallel Review of Changed Files:** A deterministic node collects the files modified on the branch and fires isolated static analyses in parallel per file, consolidating a single report.
2. **Item-by-Item Test and Fix Iteration:** A controlled loop that runs the suite, isolates the first failure, delegates the fix to the cognitive node and revalidates deterministically before moving on.
3. **Editing in Isolated `git worktree`s:** Multiple agents work on independent copies of the codebase to prevent concurrent write conflicts.

### LLM-Driven (Dynamic) Orchestration

The model itself evaluates the state at each turn and decides when to instantiate subagents or tools. It should be reserved for open-ended, highly unpredictable scenarios where the execution graph cannot be predefined in code.

---

## 3. Production Topological Patterns and Decomposition

### 3.1 Orchestrator-Subagent (*Manager-Worker*)

```text
                   +-----------------------+
                   |  ORCHESTRATOR AGENT   |
                   |  (Manages the plan)   |
                   +-----------+-----------+
                               |
            +------------------+------------------+
            | Instantiates                        | Instantiates
            v                                     v
+-----------------------+             +-----------------------+
| EPHEMERAL SUBAGENT A  |             | EPHEMERAL SUBAGENT B  |
| (Bounded Context)     |             | (Bounded Context)     |
+-----------+-----------+             +-----------+-----------+
            | Returns result                      | Returns structured error
            +------------------+------------------+
                               v
                   +-----------------------+
                   | SYNTHESIS & NEXT      |
                   | STEP                  |
                   +-----------------------+
```

- **Platform limits and contracts:** Details on the 25-thread cap in Claude Managed Agents, the blocking of `clarify`/`memory`/`send_message`/`delegate_task` in Hermes Agent, mandatory JSON error returns (`failed`, `error`, `timeout`) and briefings/schemas are in [subagent-creation-and-contracts.md](subagent-creation-and-contracts.md).

### 3.2 Generator-Verifier (*Review & Critique*) and Preventing "Early Victory"

```text
+------------------+     Generated Code    +--------------------+
|  GENERATOR AGENT | --------------------> |   VERIFIER AGENT   |
+------------------+                       +--------------------+
         ^                                            |
         |        Review Feedback / Errors            |
         +--------------------------------------------+
                      (If rejected at the Gate)
                                                      | (If approved)
                                                      v
                                           +--------------------+
                                           | COMMIT / APPROVAL  |
                                           +--------------------+
```

To avoid **early victory** (approval after 1–2 shallow tests that ignore regressions, type breakage or business rules), the verifier operates as a **black box** with deterministic tools and strict instructions:

- **End-to-End (E2E) and Property Tests:** Complete validation of flows and invariants.
- **Differential Tests:** Comparison of behavior before and after the change to catch hidden regressions.
- **Chaos Loops:** Controlled fault injection (simulated network, database outage, *rate limits*) to prove resilience.

```text
# Mandatory prompt directive for the Verifier Agent
You MUST run the complete test suite (e.g.: pytest --verbose)
before evaluating the code. It is strictly forbidden to mark the task as PASSED
based only on visual inspection of the code or partial execution.
Mark it as PASSED only if ALL tests pass with no failures.
```

### 3.3 Advisor Pattern and Shared Blackboards (*Swarms* / Persistent Teams)

- **Advisor Pattern:** An inversion where the economical executor drives the loop and consults a frontier advisor on demand — see [advisor-pattern.md](advisor-pattern.md).
- **Swarms / Persistent Teams:** They differ from ephemeral subagents in that they keep continuous state across multiple turns, their own *worktrees*, communication via a shared blackboard with mentions (`@security_agent`), training by **PARL** (*Parallel-Agent Reinforcement Learning*, training only the orchestrator while workers remain frozen — the case of Kimi Agent Swarm K2.5/K3 and Google `/swarm`) and the **critical steps** metric (orchestrator time + trajectory of the slowest subagent). The full comparison and evidence are in [blackboard-vs-subagents.md](blackboard-vs-subagents.md).

### 3.4 Decomposition Boundaries (*Good Seams* vs. *Bad Seams*) and *Fold Subagents*

Fracture lines should follow **context isolation** and **execution independence**, never organizational roles:

```text
                    [COMPLEX TASK INPUT]
                                 |
                   +-------------+-------------+
                   |     Context Boundary      |
                   v                           v
       +-------------------+       +-------------------+
       |ISOLATED RESEARCH A|       |ISOLATED RESEARCH B| -> Parallel with no
       | (Own Context)     |       | (Own Context)     |    internal dependency
       +---------+---------+       +---------+---------+
                 |                           |
                 +------------+--------------+
                              v
                    +-------------------+
                    |  FINAL SYNTHESIS  | -> Short summaries protect the main window
                    +-------------------+
```

- **Good Seams:** (1) Isolated context boundaries (a subtask generates hundreds of lines of noisy logs/data); (2) Independent parallel research paths; (3) Neutral black-box verification.
- **Anti-patterns (*Bad Seams*):** (1) Splitting by sequential phases (`Planner → Coder → Tester → Reviewer` — "telephone game"); (2) Concurrent editing of the same file/state without a *worktree*; (3) Tightly coupled components that negotiate interfaces via messages.

#### *Fold Subagents* Refactoring (Reincorporation into the Single Loop)

```text
FRAGMENTED ARCHITECTURE (ANTI-PATTERN):
[Planner] -> [Coder] -> [Tester] -> [Reviewer] (Information loss + high cost)
                        |
                        v  Apply "Fold Subagents"

REINCORPORATED ARCHITECTURE (UNIFIED PATTERN):
+-----------------------------------------------------------------+
| OPEN-LOOP SINGLE AGENT                                          |
| - System Instruction + Skills (Procedures)                      |
| - Tools with Strict Validation & Limits (Write Gates)           |
| - Single State Management in the Harness                        |
+-----------------------------------------------------------------+
```

**Decision criterion:** Fold back into the main agent (*Fold to Main*) if there are dependent sequential steps, editing of the same file/state or dominant initialization overhead; keep/create a subagent only with clean boundaries of context isolation, independent parallel research or incompatible tools/policies.

**Simplification steps:** (1) Unify execution in a single strong model; (2) Convert phase prompts into *skills* loaded on demand; (3) Move hard constraints into tools and *write gates* in the *harness*; (4) Let the agent write and update the plan in its own context.

---

## 4. Declarative Configuration of Agents and Subagents

CLI interfaces and SDKs (Claude Code, Managed Agents, Kimi Code CLI, Hermes Agent) standardize custom agents in Markdown with *YAML frontmatter*:

```markdown
---
name: strict-code-reviewer
description: Strict code reviewer focused on security, performance and test coverage. Must be invoked to audit changes before merge.
whenToUse: During the Pull Request validation phase or after code generation by implementer agents.
override: false
tools:
  - Read
  - Grep
  - Glob
  - mcp__github__*
disallowedTools:
  - Bash
---

You are a senior code reviewer specialized in distributed systems and software security.
Your role is to critically analyze the changes present in the given diff.

Rules of Conduct:

1. Inspect the code by reading the changed files and identifying race conditions or memory leaks.
2. Report findings grouped strictly by severity: CRITICAL, HIGH, MEDIUM and LOW.
3. If you identify missing unit tests for exception scenarios, refuse to approve the code.
4. Include code snippets suggesting the exact fix for each problem identified.
```

| YAML Field | Occurrence | Technical Description |
| :--- | :--- | :--- |
| `name` | Optional | Unique identifier in `kebab-case` (default: file name without extension). |
| `description` | Required | Agent's function, read by the orchestrator to decide dispatch. |
| `whenToUse` | Optional | Explicit trigger condition in review/validation pipelines. |
| `override` | Optional | Controls complete replacement vs. composition with the base agent. |
| `tools` | Optional | List or string of allowed tools; accepts glob patterns (e.g.: `mcp__github__*`). |
| `disallowedTools` | Optional | List of forbidden tools applied after the allow list. |

### Scope Precedence, Interpolation and Permissions

- **Load precedence:**

$$\text{Explicit (--agent-file)} > \text{Project} > \text{Extra} > \text{User} > \text{Plugin} > \text{Built-in}$$

  Local project files (`.kimi/agents/`, `.claude/agents/`) override user or built-in settings.
- **Prompt interpolation:** `${var}` (environment/runtime variables), `${base_prompt}` (chains onto the environment's default prompt), `${plugin_sections}` (injects sections from active extensions).
- **Permission cascade (`permission.rules`):**

```text
[ DENY Rules (Strict Denial) ]  ==> Prevail over everything
                 |
                 v
[ ASK Rules (Request Confirmation) ] ==> Prevail over Allow
                 |
                 v
[ ALLOW Rules (Automatic Execution) ]
```

### Subagent Pools and Effort Variants

```toml
[secondary_model]
default_model = "kimi-code/kimi-for-coding-highspeed"

[secondary_model.models]
"fast-worker" = "kimi-code/kimi-for-coding-highspeed"
"heavy-reasoner-low" = "deepseek/deepseek-r1-low"
"heavy-reasoner-high" = "deepseek/deepseek-r1-high"
```

Variants in the `[models]` table apply overrides to `default_effort` (`low`, `medium`, `high`, `xhigh`), allowing model and computational depth to be selected per subtask.

---

## 5. Repository Governance, *Harness* Limits and Continuous Evaluation

### Execution Modes and Deterministic Completion Gate

For structuring the root `AGENTS.md`, see [structuring-agents-md.md](structuring-agents-md.md). As for code execution permissions:

- **`manual`:** Interactive human approval for each sensitive tool.
- **`auto` (Guided):** Automates reads and checks; requires confirmation before irreversible actions.
- **`yolo` (Autonomous):** Continuous execution without human intervention, necessarily requiring a container or isolated sandbox without production credentials.

**Deterministic Completion Gate:** No change is accepted on textual self-assessment; errors return the *stack trace* and `stderr` for self-correction:

```text
+--------------------+
|    CODE CHANGE     |
+--------------------+
          |
          v
+-------------------------------------------------------------------+
| DETERMINISTIC VALIDATION GATE                                     |
| 1. Linter Execution (Exit code 0)                                 |
| 2. Type Checking / Compilation (Zero Errors)                      |
| 3. Unit and Integration Test Suite (Clean Pass)                   |
+-------------------------------------------------------------------+
          |
     +----+----+
     |         |
 (Success)  (Failure)
     |         |
     v         v
+---------+ +-------------------------------------------------------+
| APPROVE | | RETURNS ERROR TO THE AGENT WITH THE TERMINAL FAIL LOG |
+---------+ +-------------------------------------------------------+
```

### *Harness* Safety Limits (*Guardrails*)

1. **Per-Session Budgets:** Financial cap (`session_budget`, e.g.: `$5.00`), turn limit (`max_turns`, e.g.: `20`) and concurrency cap (`max_concurrent_subagents`, e.g.: `3` in the OpenAI Responses API or `25` in Claude Managed Agents).
2. **Asynchronous Circuit Breakers (*Tripwires* / *Reasoning Monitors*):** Lightweight parallel validators detect misalignment, *jailbreak*, security risk or identical repetition of tool/arguments and interrupt the loop by raising an exception in the *harness*.
3. **Human-in-the-Loop (HITL) Intervention:** *Approval gates* pause execution before destructive or external actions (database permissions, emails, payments, production commits).

### Continuous Evaluation (Three-Way *Evals* and *SwarmBench LLM Judge*)

Before consolidating topology or routing changes, run dozens or hundreds of real tasks in three parallel configurations:

1. **Configuration A (SAS Baseline):** Single agent with calibrated *effort*.
2. **Configuration B (Advisor Strategy):** Economical executor + frontier advisor.
3. **Configuration C (MAS Orchestration):** Orchestrator-Subagents or *Swarm*.

Track four metrics: **Verified Resolution Rate (black box)**, **Total Cost per Resolved Task ($ USD)**, **p50/p95 Latency** and **Tool Error/Retry Rate**.

To specifically audit the quality of the orchestrator's process (separate from the final result), **SwarmBench** uses LLM judges on three dimensions:

```json
{
  "task_decomposition": {
    "score": 85,
    "reason": "The orchestrator split the migration into subcomponents isolated by repository without creating circular dependencies."
  },
  "subagent_creation_and_task_delegation": {
    "score": 90,
    "reason": "The prompts sent to the subagents contained bounded contexts, clear schemas and objective termination criteria."
  },
  "subagent_result_aggregation": {
    "score": 80,
    "reason": "The final synthesis accurately integrated the returned error reports, discarding log redundancies."
  },
  "overall_comment": "The orchestration showed high topological efficiency, avoiding the creation of unnecessary subagents in sequential steps."
}
```

### Incremental Rollout Roadmap (6 Steps)

1. Establish the baseline with a single agent and a lean `AGENTS.md` ([structuring-agents-md.md](structuring-agents-md.md)).
2. Enable *Prompt Caching* while preserving the static prefix.
3. Adopt progressive disclosure (*Tool Search*, *Skills*, MCP scripts).
4. Introduce subagents only for isolating massive logs or orthogonal parallelism.
5. Evaluate the Advisor Strategy on complexity bottlenecks (via A/B/C Test).
6. Close the loop with deterministic gates and continuous *evals*.
