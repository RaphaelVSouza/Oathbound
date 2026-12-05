# Oathbound
Governance package for coding agents (subagents, hooks, skills) shipped as Claude, agy, and Codex plugins. Node.js 24+ (native Node APIs only, 0 npm deps; CI 26.13.1) + Rust native hook (`native/oathbound-hook`, CI 1.100.0).

## Verification Commands
- Single test file: `node --test test/build-plugin.test.cjs`
- Full JS/TS suite (CI): `node --test "test/*.test.ts" "test/*.test.cjs" "test/*/*.test.js"`
- Rust hook tests: `cargo test --manifest-path native/oathbound-hook/Cargo.toml`
- Build native hook: `cargo build --locked --release --manifest-path native/oathbound-hook/Cargo.toml`
- Docs & link audit: `node tools/audit-docs.ts` (`--staged` for Git index); touched docs must have 0 violations
- Receipt contract sync: `node tools/render-receipt-contracts.cjs --check` (`--write` after editing `tools/receipt-contract.json`)
- Build & validate package: `node tools/build-plugin.cjs claude|agy|codex <new-dir-inside-repo>`, then `claude plugin validate <dir>` or `agy plugin validate <dir>`
- Bump version: `node tools/bump-version.cjs <semver>` (`--commit --tag` for release)

## Repository Map (Read on Demand)
- Shipped skills & CLI overrides: `skills/` (optional `SKILL.<runner>.md`); runner-exclusive skills in `agy/config/skills/` (claude/skills, codex/skills and hermes/skills also supported by `tools/build-plugin.cjs`). Repo-local `.agents/skills` mirrors to `.claude/skills` (never edit the mirror by hand).
- Agents, profiles & native hook: `claude/agents/`, `agy/config/agents/`, `codex/agents/`, `native/oathbound-hook/` (shared receipts in `tools/receipt-contract.json`).
- Tools, installer, smoke tests & `bump-version.cjs`: `tools/README.md`
- Harness docs, ADRs & routing policy: `docs/README.md`, `docs/adr/`, `docs/adaptive-model-routing.md`
- Contribution & design rules: `CONTRIBUTING.md`

## Constraints & Conventions
- Consumer independence: keep this repo free of consumer project rules, hosts, paths, and secrets.
- Repo skills and agents are under development: inspect, edit, and validate them, never run them unless the user asks (use global skills and subagents for repo work).
- Ask before: changing CI/CD, secrets, dependencies, or infrastructure; commit, push, tag, delete (an explicit request naming the action or goal counts as approval).
- ADR required for architecture, contract, data, auth, infra, cost, or dependency decisions (`docs/adr/adr-template.md`, `docs/adr/como-escrever-adr.md`).
- Never overwrite existing user installations (preserve local edits, show upgrade diff) or move/delete a pushed tag (ship a new pre-release such as `0.50.0-alpha.N`).
- Use Conventional Commits (`feat(hooks): ...`). Behavior changes update `VERSION`, `CHANGELOG.md`, and matching docs in one delivery; use `tools/bump-version.cjs` so `VERSION` and the three manifests match.
- Release = tag `v<VERSION>` pushed to `main` (`release.yml` fails if tag and `VERSION` differ; `native-hooks.yml` builds per-platform binaries).

## Pitfalls
- Native hook embeds `VERSION` at compile time: rebuild it after a bump, or `test/hooks/native-parity.test.js` fails on a stale binary (skipped when absent).
- `claude` package build needs the native binary (`OATHBOUND_NATIVE_BIN`, prebuilt native/bin/oathbound-hook-platform-arch[.exe], or local release binary in `native/oathbound-hook`); binaries only run on the OS that built them.
- `tools/build-plugin.cjs` rejects existing destinations or paths outside the repo; target a new subdir under `.scratch` (gitignored).
- `hooks/hooks.json` calls native/bin/oathbound-hook without `.exe`; Windows resolves it—keep it without extension.
- `.gitattributes` enforces LF (`* text=auto eol=lf`, checked by `test/repo-eol.test.cjs`), but generated/temp files on Windows may use CRLF; normalize CRLF and sort `readdirSync` results in tests.
- In workflow YAML, plain scalars treat ` #` as a comment and truncate commands; use `run: |` and check steps with `bash -n`.

## Completion Gate
- Before reporting done, run relevant deterministic checks (`node --test` on affected tests or CI glob, `cargo test` for Rust edits, `node tools/audit-docs.ts` for doc edits, `node tools/render-receipt-contracts.cjs --check` for agent/contract edits).
- Report only commands, files, and validations actually run and observed; list any unverified or failing checks explicitly.
