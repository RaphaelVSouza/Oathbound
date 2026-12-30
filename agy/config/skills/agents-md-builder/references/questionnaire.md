# Questionnaire and Template — `agents-md-builder`

## Questions (Phase 1)
Skip what was already discovered in Phase 0. `"I don't know"` / `"none"` is a valid answer.

1. **Project**: in one sentence, what is it and for whom? Type (app, lib, service, monorepo, infra, data/ML)?
2. **Commands**: setup, build, run a single isolated test, run everything, lint, typecheck. Is there a non-standard manager (`uv`, `bun`, `pnpm`...)?
3. **Non-default conventions**: what does the team do differently from the language/framework default?
4. **Pitfalls**: what has already gone wrong with agents or new people? What looks wrong but is intentional?
5. **Boundaries**: what must the agent never do (edit generated files, migrations, deploy, new dependencies, touch secrets)? And what requires confirmation first?
6. **Testing**: policy (TDD, mocks forbidden, minimum coverage, slow/flaky tests to avoid)?
7. **Git/PR**: branch pattern, commits, mandatory CI checks, who reviews?
8. **Environment**: relevant services, database, variables, Docker, network/permission restrictions?
9. **Existing docs**: which documents should the agent read *on demand* (architecture, ADRs, runbooks)?
10. **Monorepo**: are there subfolders with their own rules that warrant a nested `AGENTS.md`?
11. **Meta**: file language, line budget (default 60).

## Writing rules (Phase 3)
- 100% static prefix: no timestamps, current branch, commit hash, or dynamic status (preserves _prompt caching_).
- Imperative, concise, one idea per bullet.
- Exact, copyable, tested commands with flags; include a command to validate **one file/test** (cheap feedback).
- Pointers (`path/to/file`) verified in the repository instead of copied code snippets or schemas.
- Multi-step flows as a numbered list; `"if X, do Y"` decisions as short bullets.
- None of: long overview, directory tree, style guide the linter already covers, code snippets/mocks, generic cognitive instructions (_"think step by step"_), one-time developer setup already documented in the README, secrets, or tool names of a single harness.

## `AGENTS.md` template
Omit empty sections:

```markdown
# <Project>
<1–2 lines: what it is + stack, only if not obvious>

## Verification commands
- Single-file test: `...`
- Tests (all): `...`
- Lint/typecheck: `...`
- Build: `...`

## Repository map (read on demand)
- <topic/module>: `docs/...` — when to read

## Constraints and pitfalls
- Always: ...
- Ask first: ...
- Never: ...
- Pitfall: ...

## Completion gate
- Before finishing, run `...` and report only validations actually executed.
```
