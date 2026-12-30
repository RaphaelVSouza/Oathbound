---
name: agents-md-builder
description: >-
  Creates, reviews, or trims a short, verified, project-specific AGENTS.md
  after silent inspection and a mandatory questionnaire. Use whenever the user
  asks to create, generate, review, audit, update, or trim AGENTS.md,
  CLAUDE.md, GEMINI.md, or a coding-agent instruction/context file.
---

# agents-md-builder

Generates a short, verified, project-specific `AGENTS.md`. Works in any coding agent: the generated file does not depend on proprietary tools.

## Core principle
`AGENTS.md` is loaded on **every** turn as a static prefix. Every line costs tokens and can dilute attention (_context rot_). Include only what the agent **cannot discover on its own** by reading the repository and what **would change one of its decisions**. Overviews, directory tours, and README copies do not help; exact commands, deviations from the default, and pitfalls do.
- **100% static prefix:** never include dynamic data (timestamps, current branch, commit hash, volatile status), so as not to invalidate _prompt caching_.
- **Deterministic > prose:** never instruct formatting, import order, or style that linters/compilers check at zero cost; point only to the command.
Default budget: **≤ 60 lines** (ceiling 80). Above 150, fail and prune.

## Workflow

### Phase 0 — Inspect before asking
Read, without asking: README, manifests (`package.json`, `pyproject.toml`, `go.mod`, `Cargo.toml`...), `Makefile`/`justfile`/scripts, CI, `.gitattributes`/`.gitignore`, linters/formatters, the actual folder structure, the `docs/` index, and any existing `AGENTS.md` / `CLAUDE.md` / `GEMINI.md` / `.cursor/rules` / `copilot-instructions`. Pre-fill answers, **do not ask what is already discoverable**, and treat an existing file as a draft subject to _documentation drift_ (old paths, broken commands, obsolete rules).

### Phase 1 — Questionnaire (mandatory before any draft)
Read [references/questionnaire.md](./references/questionnaire.md) for the 11 questions.
- If all items have already been answered in Phase 0 or by the user's explicit audit/adjustment request, skip straight to Phase 2.
- If the environment offers a native interactive question tool, use it in batches of up to 4 questions (recommended option first).
- Without one, send a numbered list in chat and wait for answers.
- In non-interactive runs, assume the defaults, record the assumptions, and mark them in the draft.
- Skip questions already answered in Phase 0; `"I don't know"` / `"none"` is valid. At most one follow-up round if answers are vague.

### Phase 2 — Filter what goes in
Each candidate line goes in only if **all** are true:
1. If I remove it, will the agent likely make a mistake? (if not, cut)
2. Is it undiscoverable via file listings, README, configs, or code? (if discoverable, cut)
3. Is it specific and verifiable, not a platitude (e.g., "write clean code")?
4. Is it worth the cost on **every** turn?

**Never include:** long code/mock snippets, complete database or API schemas, generic cognitive instructions (_"think step by step"_, _"double-check"_), or one-time developer setup that belongs in `README.md`/`CONTRIBUTING.md`.
Alternative destinations: doc in `docs/` + pointer (_progressive disclosure_); nested `AGENTS.md` in a monorepo subfolder; on-demand skill; **linter, formatter, hook, or test** when the rule can be enforced by tooling.

### Phase 3 — Draft
Follow the 4-block anatomy (commands, on-demand map, constraints/pitfalls, completion gate) and the rules in [references/questionnaire.md](./references/questionnaire.md). Omit empty sections.
- Imperative, concise, one idea per bullet; exact, verified commands with flags (including a cheap command to validate **one** file/test).
- Pointers (`path/to/file`) instead of copied code snippets; confirm that every referenced path exists, or mark it as optional/generated without ambiguous formatting.
- **Never** include tool names or proprietary syntax of a specific harness (e.g., slash commands, internal tool names) in the generated `AGENTS.md`.

### Phase 4 — Validate and approve
1. Run the validator [scripts/validate_agents_md.py](./scripts/validate_agents_md.py) on the draft (if a shell is available) or check manually: line count against the budget (60/80/150), existence of all referenced paths, absence of secrets, static prefix, and discoverable content.
2. Execute the listed commands and the repository's documentation or EOL linters/tests (if a shell is available); fix broken commands or mark `"unverified"`.
3. Show the draft/summary to the user, explaining what was **left out** and why; **ask for approval before writing** when creating from scratch or when the scope is ambiguous.

### Phase 5 — Deliver
- Write only `AGENTS.md` at the root (and nested ones only if approved). Claude, Gemini, and most modern harnesses already read `AGENTS.md` by default; only create a symlink/pointer for another filename if the user explicitly asks for it because of a legacy tool (never duplicate content).
- Explain maintenance: start minimal; add a line **only** when the agent makes the mistake again; remove obsolete lines; review every few months.

## Portability (mandatory fallbacks)
- **No question tool:** use a numbered list in chat.
- **No shell:** skip command execution and mark `"unverified"`.
- **No repository access:** run only the questionnaire and deliver the file text.
- **Generated file portability:** never mention tools specific to any harness in `AGENTS.md`.
