# Agentic Architecture and Optimization Research

Editorial consolidation of the technical notes and research compilations on agent architecture, subagents, the Advisor pattern, shared blackboards, repository governance (`AGENTS.md`) and context, cost and latency optimization.

> [!NOTE]
> **Nature of the Sources and Validation Scope:**
> - All the material in this folder consolidates the original notes originally kept in `docs/researches/`.
> - **Inherited references not revalidated:** External URLs, `arXiv` identifiers, publication titles and internal reference numbering (`Ref. N`) were preserved from the original notes **without new research and without external revalidation**.
> - **Epistemic separation:** The texts explicitly differentiate **controlled/academic benchmarks** (e.g.: `arXiv 2512.08296v3`, `DeepSWE arXiv 2607.07946`, `SwarmBench arXiv 2608.30661`), **vendor internal measurements** (e.g.: Anthropic, Google Developers/Antigravity), **operational reports/use cases** (e.g.: OpenAI *Harness Engineering*, building an OS in Antigravity) and **architectural recommendations**. Numbers and thresholds apply to the specific scope described in each section.

---

## Document Index

| Document | Description |
| :--- | :--- |
| [single-agent-vs-multi-agent-decision.md](single-agent-vs-multi-agent-decision.md) | Unified decision reference: mandatory optimizations for the single agent (*Single Agent First*), technical and empirical analysis of the sequential penalty, behavior of the 4 metrics, comparative benchmark synthesis and decision matrix. |
| [advisor-pattern.md](advisor-pattern.md) | Consolidated reference for the Advisor Pattern (*Advisor Strategy*): inverted topology, API surfaces, structural advantages, empirical divergence between model generations (April vs. November 2026), failure modes and A/B/C adoption protocol. |
| [blackboard-vs-subagents.md](blackboard-vs-subagents.md) | Topological comparison between hierarchical subagents (*Hub-and-Spoke*) and shared blackboard (*Blackboard / Swarm*), selection triggers, error amplification, race conditions and *harness* mitigations. |
| [structuring-agents-md.md](structuring-agents-md.md) | `AGENTS.md` / `CLAUDE.md` engineering: eliminating *Frankenprompts*, modular index (~100–200 lines), progressive disclosure, impact on *prompt caching* and continuous verification in CI. |
| [subagent-creation-and-contracts.md](subagent-creation-and-contracts.md) | Creating and operating subagents: computational justifications, declarative anatomy, complete briefings, `output_schema` contracts, isolation via `git worktree`, adversarial verifiers, depth/concurrency limits and production checklist. |
| [orchestration-architecture-and-workflows.md](orchestration-architecture-and-workflows.md) | Architecture and workflows in production: behavior by model family, *Parallelism Gain* and 20-term scaling equation, programmatic vs. LLM orchestration, decomposition and *Fold Subagents*, declarative configuration (YAML/TOML), governance, guardrails and evaluation (*Evals* / *SwarmBench*). |
| [context-cost-and-latency-optimization.md](context-cost-and-latency-optimization.md) | Operational optimization: diagnosis of computational inflation and PARL pathologies, Planner-Executor arbitrage, Advisor cost rules, layered context architecture, *Prompt Caching*, *Tool Slimming*, loop calibration (`effort`, `off_effort`, conciseness), async/batch flows and a 4-stage roadmap. |

---

## Provenance Map of the 11 Originals (`docs/researches/`)

| Original File (`docs/researches/`) | Destination in `docs/research/` | Editorial Treatment |
| :--- | :--- | :--- |
| `agente-unico.md` | [single-agent-vs-multi-agent-decision.md](single-agent-vs-multi-agent-decision.md) | Merged with `arquitetura-multiagente.md` and `penalidade-sequencial.md`; removed the final conversational prompt and the unsupported generic claim ("92%"). |
| `arquitetura-multiagente.md` | [single-agent-vs-multi-agent-decision.md](single-agent-vs-multi-agent-decision.md) | Merged in full, eliminating the near-literal duplication with `agente-unico.md`. |
| `penalidade-sequencial.md` | [single-agent-vs-multi-agent-decision.md](single-agent-vs-multi-agent-decision.md) | Merged preserving boundary conditions, execution traces, $\Delta I$ metrics / $D$ index, Anthropic/OpenAI guidelines and verification tests. |
| `padrao-advisor.md` | [advisor-pattern.md](advisor-pattern.md) | Merged with `vantagens-padrao-advisor.md`, preserving API surfaces, favorable/unfavorable measurements, failure modes and the A/B/C test. |
| `vantagens-padrao-advisor.md` | [advisor-pattern.md](advisor-pattern.md) | Merged with `padrao-advisor.md`, incorporating the 4 structural advantages without duplicating the identical tables and benchmarks. |
| `blackboard-vs-subagents.md` | [blackboard-vs-subagents.md](blackboard-vs-subagents.md) | Preserved as a distinct topic with normalized cross-links and removal of baseline duplication. |
| `como-criar-um-agents-md.md` | [structuring-agents-md.md](structuring-agents-md.md) | Preserved as a distinct topic with corrected Markdown formatting and cross-links to cache optimization. |
| `criando-subagentes.md` | [subagent-creation-and-contracts.md](subagent-creation-and-contracts.md) | Preserved as a distinct topic with restored formatting (headings, lists, YAML/code blocks, checklist) and deduplication of the simplicity ladder via links. |
| `guia-de-arquitetura.md` | [orchestration-architecture-and-workflows.md](orchestration-architecture-and-workflows.md) and [context-cost-and-latency-optimization.md](context-cost-and-latency-optimization.md) | Integrated by topic (topologies, decomposition, *Fold Subagents*, guardrails and *evals* in the architecture/workflows guide; token inflation, arbitrage, layers and caching in the optimization guide). |
| `workflow.md` | [orchestration-architecture-and-workflows.md](orchestration-architecture-and-workflows.md) and [context-cost-and-latency-optimization.md](context-cost-and-latency-optimization.md) | Integrated by topic (20-term equation, *Parallelism Gain*, declarative YAML/TOML, precedence/permissions, hybrid workflows and deterministic gates in the architecture/workflows guide; compiled context and caching in the optimization guide). |
| `estrategia-otimizacao.md` | [context-cost-and-latency-optimization.md](context-cost-and-latency-optimization.md) and [orchestration-architecture-and-workflows.md](orchestration-architecture-and-workflows.md) | Integrated by topic (PARL pathologies, Planner-Executor, Advisor operational rules, *Tool Slimming*, `off_effort`, async/batch flow and 4-stage roadmap in the optimization guide; folding criteria in the architecture/workflows guide). |
