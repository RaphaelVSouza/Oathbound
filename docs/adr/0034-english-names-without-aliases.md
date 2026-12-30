---
status: Accepted
date: 2026-12-29
decision-makers: [Raphael Vieira]
---

# 0034 - Rename the remaining Portuguese names to English without aliases

## Context and Problem Statement

[ADR-0012](0012-share-cross-cli-rules.md) requires English across the project and asks for a compatibility path when a public name changes. Portuguese names remain in the audit log fields, the audit extractor, two shipped hook files, the architecture review command and the measurement tools. Oathbound is still an alpha release, and its maintainer can reinstall it.

## Decision Drivers

- One name per concept in code, data and docs.
- No alias code to maintain during the alpha.

## Considered Options

| Option | Outcome |
| --- | --- |
| Rename everything at once and reinstall | Chosen. |
| Rename and keep accepting the old names | Rejected. It adds dual readers, duplicate files and tests for a small number of users. |
| Rename internal names only | Rejected. It leaves the public surface in two languages. |

## Decision Outcome

We will rename every Portuguese name in one release, without aliases. This replaces the compatibility requirement of ADR-0012 for this change only.

### Public names

| Surface | Before | After |
| --- | --- | --- |
| Claude Code command | `revisao-arquitetura` | `architecture-review` |
| Hook files | `audit-resumo.js`, `redigir.js` | `audit-summary.js`, `redact.js` |
| Extractor options | `--inicio`, `--fim`, `--saida`, `--fuso` | `--start`, `--end`, `--output`, `--timezone` |
| Extractor files | `eventos.jsonl`, `metricas.json` | `events.jsonl`, `metrics.json` |

### Audit record (`agent-audit.jsonl`)

| Before | After |
| --- | --- |
| `produtor` (`nome`, `versao`) | `producer` (`name`, `version`) |
| `tentativa` | `attempt` |
| `modo_instalacao` | `install_mode` |
| `agente` | `agent` |
| `sessao`, `sessao_id` | `session`, `session_id` |
| `ferramenta` | `tool` |
| `bloqueado` | `blocked` |
| `motivo` | `reason` |
| `erro` | `error` |
| `desconhecido` | `unknown` |
| `somente_leitura` | `read_only` |
| `limite_de_leitura` | `read_limit` |
| `acao_destrutiva` | `destructive_action` |
| `politica_do_agente` | `agent_policy` |
| `chamada_repetida` | `repeated_call` |
| `stdin_grande`, `json_invalido` | `stdin_oversized`, `json_invalid` |

`ts`, `agent_id` and `tool_use_id` stay the same. The extractor output also uses English keys and values, and its `schema_version` becomes 2.

### Consequences

- **Good:** readers, writers and docs share one vocabulary.
- **Bad:** the extractor and the audit summary do not interpret records written before this release. The old log files are not modified or deleted.
- **Bad:** scripts that call the old command, files or options stop working.
- **Bad:** an upgrade can leave the old workflow and hook files behind. A clean installation removes them.
- **Neutral:** some Portuguese stays on purpose: identifiers of retired agents that the installer cleans up, words matched in user prompts, and test text for accented characters.

### Confirmation

The JS/TS and Rust test suites, `node tools/audit-docs.ts`, and a search for the old names outside this file and `CHANGELOG.md`.

## References

- [ADR-0012](0012-share-cross-cli-rules.md)
- [ADR-0016](0016-security-and-audit-hooks.md)
