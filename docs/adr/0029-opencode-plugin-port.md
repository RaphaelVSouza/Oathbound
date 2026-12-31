---
status: Proposed
date: 2026-12-29
decision-makers: [Raphael Vieira]
---

# 0029 - Ship Oathbound to OpenCode as a self-contained local plugin

## Context and Problem Statement

Oathbound had no OpenCode target. OpenCode 2.7.0 loads plugin directories from its configuration directory, lets a plugin register agents and skills, and lets it intercept tool calls, but it does not read Claude plugin packages or Claude hook files. Users may already own agents and skills with the same names as the Oathbound ones.

## Decision Drivers

- Never overwrite user agents, skills or configuration.
- Keep one implementation of the guard rules.
- Add no npm dependency.
- Keep the other host packages unchanged.

## Considered Options

| Option | Benefit | Cost |
| --- | --- | --- |
| Copy agents and skills into the user's configuration directories and ship a hook-only plugin | Files are visible and editable as ordinary agents. | Writes into shared directories, and names collide. |
| One plugin directory that registers namespaced agents, registers skills and runs the guard | Install and uninstall stay inside one directory. | Depends on the plugin agent and skill APIs. |
| Reimplement the guard rules in JavaScript | No binary to ship. | Two implementations of security rules that can drift. |

## Decision Outcome

The OpenCode guard fallback in this decision is revised by [ADR-0040](0040-opencode-guard-and-receipts.md).

Chosen option: one self-contained plugin directory, built by an `opencode` writer following [ADR-0020](0020-host-package-strategies.md).

- Agents are converted from `claude/agents/` at build time and registered as `oathbound-<role>`. An agent the user already defined under that ID is not modified. Skills keep their IDs, and a skill already present in the registry is not replaced.
- OpenCode Sentinel preloads the packaged AppSec snapshot and both audit checklists in its generated prompt. Inlining adds prompt tokens but makes the references independent of the project, skill registry, and optional skill installation. Sentinel uses the offline snapshot and asks the parent for official mapping evidence when needed. It reports unverified mappings as gaps without dropping supported findings.
- The OpenCode Oathkeeper profile owns delegation budgets and review triggers and cadence. Its staged workflow reference omits the corresponding portable rules while retaining shared procedures. Required verification has separate accounting so it stays available after the four optional slots are used. Explicit cost and total limits still apply. This is prompt guidance; the plugin does not enforce the counts.
- The OpenCode Assayer still emits one `VERIFY:` line per distinct question. Oathkeeper forwards related questions as a numbered batch to Scholar. Each answer needs official evidence for the requested version. The batched receipt preserves unanswered question IDs for focused rechecks.
- Conversion rewrites Claude tool names, skill IDs and role IDs to their OpenCode names, so a prompt needs no translation table. A role replacement that no longer matches its source fails the build. OpenCode Scholar has one ordered research path in place of the shared lookup list. The package leaves out Oathkeeper guidance written for the other hosts.
- Converted agents carry only `deny` permission rules. An `allow` rule would be appended after the user's rules and override them.
- A `tool.execute.before` hook refuses any tool outside the role's Claude tool list, including MCP and plugin tools that permission rules alone would leave available. For `shell` and `read` it sends a Claude-shaped payload to `oathbound-hook plugin-agent-guard`. A thrown error blocks the call.
- When the guard cannot run (a missing binary, an exit code other than 0 or 2, a 5 second timeout or unreadable output), `shell` is refused for roles that have it without any file editing tool: `assayer`, `sentinel` and `witness`. For them the guard is the only thing that keeps `shell` read-only. Every other call proceeds, as with a Claude Code command hook, and the first one in a session carries a warning in its result. The tool allowlist does not depend on the binary.
- The plugin option `tools` adds MCP tool patterns to a role's allowlist. A pattern that could match a built-in or plugin tool is ignored, so the option cannot widen a role to `shell`, `edit` or Code Mode. Each role gets a `deny` rule for the MCP servers it cannot use, which keeps their instructions out of its prompt. The rules are rebuilt when a server changes, because OpenCode can load the plugin before it registers the servers.
- Agents, skills and models are read before they are registered, and a bad one costs only itself, because an exception inside a registration disables the whole plugin, guard included.
- Audit records go to `~/.oathbound/state` unless `AGENT_AUDIT_DIR` is set. The binary labels them as plugin records.
- Models are inherited from the parent session unless the plugin option `models` maps a tier or an agent ID to `provider/model#variant`.
- The installer supports `--runner opencode` only when named. `all` does not include it.
- The plugin option `routes` is one named table of `{ model, use }`. The main agent chooses a name through an optional `route` field that the plugin adds to OpenCode's `subagent` tool, and the plugin swaps it for the model before the call runs. Without `routes`, the tool is unchanged.

Rejected alternatives for choosing a model per delegation:

| Alternative | Why rejected |
| --- | --- |
| One agent per model | Too many agents. |
| Community plugins | They ship their own agents, only do provider fallback, or set one model for all subagents. |
| A classifier on each turn | Extra cost and latency before there is evidence it is needed. |

### Consequences

- **Good:** No user agent, skill or configuration file is written, and the other host packages are unchanged.
- **Bad:** The package contains a binary for one platform, as in [ADR-0009](0009-per-platform-native-hook-packaging.md). _Mitigation:_ build on the machine that runs it.
- **Bad:** The guard still fails open for `read` and for the `shell` of roles that can edit files. _Mitigation:_ the agent sees a warning once per session.
- **Bad:** Without a working binary, `assayer`, `sentinel` and `witness` have no `shell`. _Mitigation:_ the refusal gives the reason and tells the agent to report it.
- **Bad:** An MCP tool enabled through `tools` can carry data out of the project. _Mitigation:_ it is off by default, and the role is told to send no project data, which is not enforced.
- **Bad:** The plugin API may change between OpenCode releases. _Mitigation:_ repeat the smoke test below on each upgrade.
- **Neutral:** The main session is not guarded, as with the Claude plugin, whose guard applies to `oathbound:` agents.
- **Bad:** Routes depend on plugin APIs with no stability promise. _Mitigation:_ the plugin warns if the tool update did not apply.
- **Bad:** Code Mode `agent()` calls do not go through the `subagent` tool, so routes do not apply to them. This comes from reading the source and was not tested.
- **Neutral:** The quality of the route choice depends on the main agent.

### Confirmation

`test/opencode.test.cjs` covers conversion, the package, the guard adapter and the installer. A manual smoke test on OpenCode 2.7.0 and Windows used an isolated configuration directory and a local scripted model provider: the eight agents were listed, `git push` from `oathbound-smith` was refused both directly and as a launched subagent, `read` without `limit` from `oathbound-scout` was refused, and existing user skill and agent definitions were kept. Linux, macOS and Playwright MCP tool names were not tested.

Package and prompt tests cover the delegation policy and batched receipt text. Model adherence, token savings, and approval frequency need a paired task benchmark. Keep the existing Sentinel triggers until a comparable test set with planted findings can show that narrower triggers preserve defect detection without more approvals.

For routes, `test/opencode.test.cjs` has unit tests, and OpenCode 2.7.0 on Windows was run with a local scripted model provider for these cases: a routed call, an unknown route, three calls in one message, no route, a route combined with `model`, a follow-up, an unavailable model and a malformed table. Real models were then tried once each: four routed calls in one message ran on DeepSeek Flash, Haiku, Sonnet and Opus according to the child session records. In three delegations without a named route, GPT-6.2 Sol chose `cheap` for a rename and `deep` for a concurrency analysis, and left out the route for a small feature, which ran on the agent's default. Three samples do not establish how reliable that choice is.

## References

- [OpenCode plugins](https://opencode.ai/docs/build/plugins/server/)
- [OpenCode permissions](https://opencode.ai/docs/permissions/)
- [Claude Code hooks](https://code.claude.com/docs/en/hooks)
- [Usage](../opencode/README.md)
