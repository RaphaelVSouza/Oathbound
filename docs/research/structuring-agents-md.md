# Structuring and Governing `AGENTS.md`

> [!NOTE]
> The numbers, platform limits, and case studies below come from the publications and measurements inherited from the original notes (`docs/researches/como-criar-um-agents-md.md`), without external revalidation. For general techniques for *prompt caching* optimization and deferred loading at runtime, see [context-cost-and-latency-optimization.md](context-cost-and-latency-optimization.md).

## 1. Premise Correction and Deterministic Baseline

Piling up rules, style conventions, complete schemas, and diagrams into a single `AGENTS.md` (or `CLAUDE.md`) produces the **"Frankenprompt"**: a monolithic file with conflicting instructions, diluted attention (*context rot*), and a high fixed cost on every turn.

Before writing any instruction in `AGENTS.md`, the repository architecture should apply three principles:

1. **Enforcement by Linters and Compilers (not by prompts):** Mechanical rules for formatting, import ordering, or typing should be applied by deterministic tools (`eslint`, `prettier`, `ruff`, `tsc`) at zero token cost. `AGENTS.md` should state only the verification command.
2. **Progressive Disclosure:** The root file acts as an **index and pointer map**; detailed documentation lives under `docs/` or in modular *skills* read on demand.
3. **Rigid Preservation of *Prompt Caching*:** `AGENTS.md` makes up the static prefix sent to the API. Including dynamic data (timestamps, commit hash, current branch) invalidates the prefix cache on every request.

---

## 2. Sizing and Limits Documented by Provider

Vendor engineering guidelines converge on short, modular root files:

- **OpenAI (*Harness Engineering*, Ryan Lopopolo, February 11, 2026 — operational case report):** While developing a product with ~1 million lines of code and ~1,500 PRs through Codex agents, a monolithic `AGENTS.md` failed due to context saturation, difficulty of auditing, and *documentation drift*. The solution was to reduce it to an **index of about 100 lines** pointing to structured documents in the repository.
- **Anthropic (*Costs Docs*, 2026 — official guideline):** Recommends keeping `CLAUDE.md` ideally **under 200 lines**.
- **Anthropic (*When to fold subagents into your main agent loop*, Diane Sarkis, Oct 2026 — internal report/measurement):** Reduced Claude Code's system prompt by **more than 80%** by replacing monolithic blocks with progressive disclosure (*Tool Search* and *Skills*). In an enterprise comparison reported in the same article, execution in the lean loop was **~2× faster**. In triage measurements with Sonnet 5, exposing bloated tool catalogs raised the cost from **$0.55 to $1.02** per run, while on-demand loading kept the cost at **$0.55–0.56** with no loss of accuracy.
- **Google Antigravity (platform limit):** Shared budget of **20,000 tokens** for *always-active rules*; larger files are demoted to on-demand references.
- **Hermes Agent (Nous Research — platform limit):** Precedence order `.hermes.md` > `AGENTS.md` > `CLAUDE.md`, with default automatic truncation at **20,000 characters** per file.
- **Google ADK 2.0 / Antigravity (*Context as a Compiled View*):** Segregation between durable storage (*Sessions / Artifacts* addressable by URI) and a minimal compiled projection (*Working Context*) to avoid *lost-in-the-middle*.

---

## 3. Technical Anatomy of an Optimized `AGENTS.md`

An `AGENTS.md` with a high signal-to-noise ratio is organized into four objective, static blocks:

```markdown
# Project Guidelines (AGENTS.md)

## 1. Essential Verification Commands

- Install dependencies: `pnpm install --frozen-lockfile`
- Run the unit test suite: `pnpm test:unit`
- Run a specific integration test: `pnpm test:integration -- tests/api/user.test.ts`
- Lint and type check: `pnpm lint && pnpm typecheck`
- Build: `pnpm build`

## 2. Repository Map (Progressive Disclosure)

Consult the documents below on demand when the task touches the corresponding modules:

- General architecture and data flow: `docs/architecture.md`
- Database schema and migrations: `docs/database.md`
- API contracts and authentication: `docs/api-contracts.md`
- Procedure for asynchronous queues: `docs/workers.md`

## 3. Hard Operational Constraints

- Generated files: NEVER manually edit `src/generated/*` or lockfiles (`pnpm-lock.yaml`).
- Commits: Conventional Commits standard (`feat:`, `fix:`, `refactor:`).
- Dependencies: Adding external packages without explicit approval is forbidden.

## 4. Mandatory Completion Gate

No task is complete before the deterministic tests pass.
Before reporting completion, run `pnpm lint && pnpm test:unit` and state the observed result.
```

### What Not to Include in `AGENTS.md`

1. **Long code snippets and mocks:** They consume thousands of tokens and induce rigid imitation; the agent should read the real tests that exist in the repository.
2. **Complete database or API schemas:** They should stay in `docs/` or in the schema files (e.g., `schema.prisma`) to be read on demand.
3. **Generic cognitive instructions:** Phrases such as *"think step by step"*, *"be a senior engineer"*, or *"double-check"* are redundant in current reasoning models. In Anthropic's audit tests (*Prompt Audit*, 2026), removing these legacy instructions reduced costs and improved accuracy.

---

## 4. Impact on the Four Architectural Metrics

Comparison between a monolithic `AGENTS.md` (~15,000–20,000 tokens) and a modular index (~800 tokens):

| Metric | Behavior with a Lean `AGENTS.md` | Rationale and Sources |
| :--- | :--- | :--- |
| **(a) Total Tokens** | Substantial reduction on simple tasks; neutral on broad tasks | On targeted tasks, it avoids resending ~15,000 tokens on every turn. On long tasks, the relevant docs are read selectively on demand. |
| **(b) Main Agent Context** | Drastic reduction of the initial window (~800 vs. 15,000–20,000 tokens) | Prevents diluted attention (*context rot*, Anthropic *Effective Context Engineering*, 2025), keeping focus on the files being edited. |
| **(c) Dollar Cost** | Significant reduction per task | Combines lower base volume with cache stability: *prompt caching* reduces input costs by **83%–86%** and a static prefix sustains cache read rates of **89%–93%** (*Optimizing for Cost and Intelligence*, Ref. 16/24 in the original notes). |
| **(d) Latency (TTFT)** | Drop in Time to First Token | Smaller prefixes reduce *prefill* cost at session start and after tool calls. |

### Internal Cache-Break Measurement (Anthropic, Oct 2026, Ref. 18)

In an internal Anthropic evaluation (*Optimizing for Cost and Intelligence*) with a conversation of **~100,000 tokens** on the Claude Opus 5.5, Sonnet 5.5, and Fable 5.1 models, inserting a single dynamic status line of **25 tokens at the start of the system prompt** invalidated the entire session cache, forcing a rewrite of ~101,000 tokens per request and raising the cost from **$0.59 to $4.24 (>7× more expensive)** with no quality gain. For this reason, `AGENTS.md` must remain **100% static**.

---

## 5. Failure Modes and Continuous Verification Criteria

1. **Organizational Frankenprompt:** Multiple engineers accumulate local exceptions until the file exceeds 500 lines.
   - *Verification criterion:* Keep a single *owner* or maintaining team approving changes to the root `AGENTS.md`; move module-local rules to the subdirectory's `README.md` or `docs/`.
2. **Documentation Drift:** Commands or paths cited in `AGENTS.md` become outdated and lead agents to repeated failures in the terminal.
   - *Verification criterion (Gardener Agent / CI):* Following the pattern reported by OpenAI in *Harness Engineering*, keep a CI job that validates that referenced paths exist and that the listed commands run with exit code zero.
3. **Cache Violation from Frequent Edits:** Daily changes to `AGENTS.md` invalidate the team's shared cache.
   - *Verification criterion:* Monitor `cache_read_input_tokens` vs. `cache_creation_input_tokens` in telemetry; stable repositories maintain a cache read rate between **84% and 94%**.
