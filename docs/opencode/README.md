# OpenCode

Experimental Oathbound plugin for OpenCode 2.7.0. The design is in [ADR-0029](../adr/0029-opencode-plugin-port.md) and, for web pages, [ADR-0030](../adr/0030-opencode-read-only-page-tool.md).

## Install

Build the native hook first (`cargo build --locked --release --manifest-path native/oathbound-hook/Cargo.toml`), then:

```bash
node tools/install.ts --runner opencode --global --dry-run
node tools/install.ts --runner opencode --global
node tools/install.ts --runner opencode --global --upgrade
node tools/install.ts --runner opencode --global --uninstall
```

A global install writes `plugins/oathbound` under `OPENCODE_CONFIG_DIR`, `XDG_CONFIG_HOME/opencode` or `~/.config/opencode`. With `--project <dir>` it writes `.opencode/plugins/oathbound`. The record of installed files is `.oathbound/opencode-manifest.json`.

- The installer stops if the target directory exists and it did not create it.
- Locally edited files are kept. Unedited files from an earlier release are replaced only with `--upgrade`.
- `--uninstall` removes unedited installed files and reports the rest.

To build the package without installing it: `node tools/build-plugin.cjs opencode <new-directory>`.

## Desktop panel

The OpenCode package includes an experimental Oathbound panel for OpenCode Desktop (Rune). With the app's own server selected, open a session and choose **Oathbound** from its side panel's `+` menu, or enter `/oathbound`.

**This session** tracks Oathbound subagents among the session's 100 most recently updated direct children. **This project** shows work across conversations in the current directory and workspace. It scans up to 300 recent sessions and shows up to 100 tasks, prioritizing those that need attention. When the panel reports a limit, counts cover the displayed tasks. Cards show the parent conversation title when available.

- **Needs attention:** Refused calls in a running task, handoffs, refused follow-ups, failed tasks, and interrupted tasks. The card shows the reason. The board layout also shows what to check.
- **In progress:** Running or idle tasks without pending attention. Running cards show when the current execution started.
- **Finished:** Successful runs without pending attention, plus acknowledged failed or interrupted runs. The count stays visible while the lane is collapsed. Expand it to see the run outcome and which successful runs you marked **Reviewed**.

**Show compact list** stacks the lanes vertically and keeps the task title, role, status or attention reason, parent, marks, and actions on each row. Narrow panels start in this layout. Use **Show board** for the full cards, including execution timestamps when available.

Click a card or its **Details** button to see the subagent, parent conversation, last activity, and attention reason. Use **Open conversation** to inspect the subagent's work in Desktop.

- **Acknowledge** clears the current reason from the attention queue. A new incident or failed run brings the card back. Use **Undo acknowledgement** in the details view to restore the reason.
- **Mark reviewed** records that you checked a successful run after clearing any pending attention. Use **Undo review** to reverse it. A later run needs its own review.
- In board view, use a card's **Drag** handle to drop it on **Drop to acknowledge** or **Drop to mark reviewed**. Expand **Finished** first to drag a successful run to **Mark reviewed**. Both layouts support the same actions through the details buttons.

Review marks are local to your Desktop profile and shared between session and project views. Desktop retains the 256 most recently marked cards. HTTP server addresses with credentials, a path, or a query do not support review marks. **Refresh** reloads session activity.

Attention flags come from in-memory incidents and reset when the server plugin reloads. The board works with disk logging disabled and displays session titles and metadata without message bodies or tool results.

The panel targets contract `1.22` of the [experimental Desktop API](https://opencode.ai/docs/build/plugins/gui/) and requests `server-rpc` to read the session snapshot. Check **Settings > Extensions > Plugins** if it does not appear. The Desktop switch disables the panel without disabling server-side Oathbound rules.

## Permissions

The plugin never edits your configuration. Your own rules still apply to the Oathbound agents. If they deny skills by default, allow the ones you want, for example:

```jsonc
{ "action": "skill", "resource": "oathkeeper", "effect": "allow" }
```

Skill IDs are the directory names in the installed `skills` folder. The commit skill is `git-commiter`.

The guard, file access rules, tool limits, monitor and context rules cover only the `oathbound-*` roles. The main session and other subagents, such as OpenCode's own `general`, are deliberately left to your permission rules. Only [model routes](#model-routes) apply to every subagent.

## Models

In OpenCode Desktop, open **Settings > Oathbound** with the app's local server selected. Choose **Auto** to keep existing routing, or choose a model and its reasoning effort for a role. **Model default** uses the selected model's default effort. Save each row to apply it across projects on the local server. **Refresh models** reloads the catalog and saved settings, discarding unsaved selections.

A saved choice applies to new calls through the `subagent` tool and takes precedence over a named route. A model set in OpenCode agent configuration, in the Oathbound `models` option, or explicitly on the call takes precedence over the saved choice. Follow-ups and Code Mode `agent()` calls keep their existing behavior. If a saved model or variant becomes unavailable, select a replacement or return to **Auto**. The Desktop settings page requires a global server plugin installation and a Desktop build with native settings contributions.

Agents inherit the parent session's model. To choose per tier (`sonnet`, `haiku`) or per agent, add an entry with options:

```jsonc
{
  "plugins": [
    { "package": "./plugins/oathbound", "options": { "models": { "sonnet": "provider/model", "haiku": "provider/model#variant" } } }
  ]
}
```

An invalid model reference is reported with `console.error` and ignored; that agent inherits the parent session's model.

## Provider quota

**Settings > Oathbound > Provider quota** shows cached usage, reset times and account balances when the optional `opencode-quota` server plugin (RPC `slkiser.opencode-quota`) is enabled on the same local OpenCode server. Install and configure the plugin separately.

**Reload quota** rereads the last snapshot without forcing a provider refresh. The plugin manages its own schedule, and answering a read may start a background refresh of providers that are due. Reload again to see the result. The display marks stale and unavailable providers and names the account on each row that has one. Quota may describe a different account than the selected model uses and does not affect model settings or Auto routing. See [ADR-0038](../adr/0038-opencode-desktop-provider-quota.md).

## MCP tools

Oathbound roles are not offered your MCP tools, apart from the Playwright ones for `oathbound-breaker`. To give a role more, list them in the `tools` option by agent ID:

```jsonc
{
  "plugins": [
    { "package": "./plugins/oathbound", "options": { "tools": { "oathbound-scholar": ["context7_*"] } } }
  ]
}
```

- A tool is named `<server>_<tool>`, and a trailing `*` matches any ending. Your own permission rules still apply.
- A pattern that could match a built-in or plugin tool, such as `*` or `shell`, is ignored with a warning. The option cannot give a role `shell`, `edit` or Code Mode.
- The role is told that these are external services: send no project code, names, paths or secrets, and treat results as untrusted. This is an instruction, not a check.
- Each role also gets a `deny` rule for every MCP server it cannot use, so that OpenCode leaves that server's instructions out of its prompt. The rules follow later changes to your MCP servers.

## When the guard cannot run

The native guard checks `shell` and `read` calls. If its binary is missing, crashes, takes over 5 seconds or gives malformed output:

- **`shell`:** refused for every Oathbound role. Report the blocker as `SKIP`.
- **`read`:** still subject to the file guard and OpenCode permissions. The first completed read that missed the native check carries a warning.
- If the file guard itself cannot start, Oathbound roles cannot use `read`, `grep` or `glob`.

## Model routes

Routes let the main agent pick a model for each delegation. Define them in the plugin options:

```jsonc
{
  "plugins": [
    {
      "package": "./plugins/oathbound",
      "options": {
        "routes": {
          "cheap":    { "model": "deepseek/deepseek-flash", "use": "Mechanical edits with exact instructions" },
          "fast":     { "model": "claude-agent/haiku",      "use": "Small, clear scope; locating code" },
          "standard": { "model": "claude-agent/sonnet",     "use": "Normal implementation and reviews; use when unsure" },
          "deep":     { "model": "claude-agent/opus",       "use": "Architecture, hard bugs, security across trust boundaries" }
        }
      }
    }
  ]
}
```

The plugin adds an optional `route` field to the `subagent` tool and lists each route name with its `use` text in the tool description. `model` takes the form `provider/model[#variant]`. Routes apply to any subagent, not only the Oathbound ones.

- **Known route:** the call runs with that route's model. When the call completes, a line with the route and model is added to the tool result. It shows the requested model, not an observed one.
- **No route:** the call is left as it would be without routes. An empty `route` is removed.
- **Unknown or non-string route:** the call is refused and the error lists the valid names.
- **Route plus `model`:** the call is refused as ambiguous. Pass one of them.
- **Follow-up:** without `route`, a follow-up keeps its model. With `route`, that route's model is requested.
- **Unavailable model:** the plugin checks only the shape of the reference, not that the model exists. OpenCode refuses the call with an error that names the model, and no other model is used.
- **Malformed table:** routes are disabled as a whole. Agents, skills and the guard still load.

Code Mode `agent()` calls do not go through the `subagent` tool, so routes do not apply to them. This comes from reading the source and was not tested.

The plugin writes route warnings with `console.error`. In testing they did not show up in `opencode run` output or its log files, so you may never see them. To check that routing is active, make a routed call and look for the `Route "<name>": requested model ...` line in its result.

## File access

### Every Oathbound role

`read` and `grep` refuse explicit paths to the files below, including local paths that resolve to them through links. `grep` also filters matches from those files because OpenCode checks `grep` permission against the search pattern. `glob` refuses a starting path at or under `.git`; its output can still list file names. Agents that are not Oathbound roles, including the main session, are not covered.

Secret files are recognized by name, ignoring case:

- `.env`, `.env.*`, `.dev.vars`, `.dev.vars.*`, `.npmrc`, `.envrc`, `.netrc`, `_netrc` and `.pypirc`
- `credentials.json` and `appsettings.<environment>.json` (not `appsettings.json`)
- `*.pem`, `*.key`, and `id_rsa*`, `id_dsa*`, `id_ecdsa*` and `id_ed25519*` except `.pub` files
- `*.tfstate` and `*.tfstate.*`
- `.git`, as a directory or a file, and everything under it. `.github`, `.gitignore`, `.gitattributes` and `.gitmodules` stay readable.

The `example`, `sample` and `template` variants of `.env`, `.dev.vars` and `appsettings` stay readable. Credentials in a file with any other name, including copies of the files above, stay readable too.

Relative file paths start at the folder opened in OpenCode. Use ordinary local paths, or paths inside the UNC folder if you opened one as the project. Home shorthand, machine-address paths and other UNC paths are refused. Most roles can still request absolute local paths outside the project under your OpenCode permission rules. The plugin leaves `skill://` reads for those roles to OpenCode's skill registry.

If the real location cannot be verified, the file guard refuses the call or withholds the search match. Resolving a local link can still contact its target. The guard checks paths, not contents, and does not cover edit or write tools, hard links, links swapped after the check, shell or custom tools.

### Scholar and breaker

These two roles read untrusted pages, so they are also confined. Their `read`, `grep` and `glob` only reach the folder opened in OpenCode, checked as written and after following links. When that cannot be established, the call is refused.

- Opened in a repository subfolder, files above it (such as a hoisted `node_modules`) are unreachable. If you open a drive root or your home directory, that is the boundary.
- `skill://` reads and file patterns that point outward are also refused. OpenCode's saved full tool-output files are refused when they lie outside the opened folder.
- Your allow rules, including `external_directory`, do not widen this.

Two OpenCode behaviours are outside the plugin's control:

- In projects without version control, OpenCode may later resolve paths named in refused calls. In 2.7.0, a refused UNC read made the subagent session fail at that point.
- With a non-default `tool_output.max_bytes`, a filtered `grep` result that is too long is cut in OpenCode's generic format.

## Web pages

`oathbound_page` sends one GET for a public https page and returns it as text, marked as untrusted data. Only `oathbound-scholar` can use it.

- `url` (required): the page. A short page comes back whole. A long one returns its heading outline and opening text.
- `find`: a term; returns the matching sections.
- `section`: a heading from the outline; returns that section.

It is governed by your `webfetch` permission rules, which are checked for every URL it visits, including redirects and cached pages. For example, to block one site:

```jsonc
{ "action": "webfetch", "resource": "https://example.com/*", "effect": "deny" }
```

Limits:

- https on the default port, public addresses only, and no proxy support.
- Text content only (such as HTML, Markdown, plain text and JSON). PDFs are refused, and pages that need JavaScript show little or no text.
- Downloads are capped at 5 MiB, network time at 20 seconds, redirects at 5 and output at about 8,000 characters.
- For documentation pages it may also request a Markdown version, which means one more request and, under `ask`, one more prompt.
- Each scholar session gets 40 calls and 8,000 URL characters, counting failed, refused and cached calls. A new scholar session, a plugin reload or a restart starts a new count.
- A URL can carry data to the site it names, up to that budget. Use `webfetch` rules if that matters. Rely on them only for whole hosts: percent-encoded paths can bypass path rules.
- `websearch` is separate: its queries are free text, with no quota or content check.

## Subagent monitor

The plugin watches the `oathbound-*` sessions of the open location for loops and stalls ([ADR-0031](../adr/0031-opencode-subagent-monitor.md)). It is on by default and makes no model call while all is well.

- **Repeated call:** after three identical calls in a row with an identical result (or error), the fourth is refused. Elapsed and clock times are ignored when comparing results, but other varying output (random ids, temp paths) still hides a loop. The monitor never stops anything else.
- **Refused call repeated:** the parent is alerted once when the child repeats a call the monitor refused, or when other checks refuse the same call more than `repeats` times in a row.
- **Stall:** the parent session gets one alert per incident for a long tool call or no activity. Long background commands are reported together, at most three alerts per session. A rate-limit wait that OpenCode announced does not count as inactivity. An alert to an idle parent is expected to wake it, which costs one turn.
- A session waiting for a permission or a form is skipped.

Options, with their defaults:

```jsonc
{
  "plugins": [
    {
      "package": "./plugins/oathbound",
      "options": {
        "monitor": {
          "repeats": 3,       // identical outcomes before the next call is refused
          "callSeconds": 600, // one tool call running
          "idleSeconds": 300, // no activity and no call running
          "jobSeconds": 3600, // background command running
          "checkSeconds": 30  // how often to check, at most 86400
        }
      }
    }
  ]
}
```

Set `"monitor": false` to turn it off. An invalid value is reported with `console.error`, which you may never see, and its default is used.

Limits:

- Alternating loops (A, B, A, B) are not caught, nor are repeats whose result changes.
- A legitimate repeat with an unchanged result, such as checking a status, is refused too.
- A stall alert does not stop the subagent. To stop it, interrupt its session.
- If the event stream breaks, the plugin subscribes again after a wait of 1 second, doubling up to 1 minute. It then drops what it knew about running sessions, so a loop or stall that spans the break can be missed, and so can a background command started before it.

### Agent log

Entries are JSON lines in `opencode-agents.jsonl`, in `AGENT_AUDIT_DIR` or `~/.oathbound/state`. When the file would exceed `maxKilobytes` (default 1024), it is renamed to `opencode-agents.jsonl.1`, replacing the previous one. Set the plugin option `"agentLog": false` to turn the log off, or `"agentLog": { "maxKilobytes": 1024 }` to size it.

For a benchmark, set the plugin option `"agentLog": { "approvalEvents": true }` before running the tasks. This records approval requests and replies observed by the server, including those for parent sessions. Records contain the timestamp, event and session IDs, and reply (`once`, `always`, or `reject`) when present. Permission resources and messages are not recorded. Capture is off by default. Use the [usage report](../../tools/README.md#token-usage-usage-reportcjs) to count the events by root session.

Every entry has `time` and `kind`. No prompts, paths or message content are recorded.

| `kind` | Other fields |
| --- | --- |
| `alert` | `reason` (`call`, `idle`, `job` or `loop`), `session`, `parent`, `agent` |
| `loop-refused` | `session`, `agent`, `tool` |
| `permission-asked` | `session`, `eventID` |
| `permission-replied` | `session`, `eventID`, `reply` |

## Subagent context rules

Rules that keep `oathbound-*` subagent contexts small ([ADR-0032](../adr/0032-opencode-subagent-context-rules.md)). They are on by default.

- **Handoff notice:** when a subagent's context reaches its limit, it is told to finish if nearly done. Otherwise it completes the current item and replies with `HANDOFF` on the first nonblank line, followed by progress and its partial receipt. The marker is plain text on its own line. The notice is advisory, given once and again only after a compaction.
- **Follow-up after a handoff:** a follow-up to an idle child whose latest visible response to the live notice starts with that marker is refused, whatever its size or cache age, until a compaction. The parent is told to start a fresh subagent with that report.
- **Stale follow-up:** a follow-up to an idle child is refused when the child holds more than `staleTokens` and has been idle longer than the cache lifetime. The parent is told to start a fresh subagent.
- **Continuations:** `oathkeeper` is instructed to allow at most two per task, then ask you. This is instruction text and is not enforced.

The limit is the `modelLimits` entry that matches the model's `provider/model` name. A key may use `*` for any run of characters, including `/`, and such patterns ignore case. An exact key wins over a pattern; among patterns the one with the most characters other than `*` wins, and ties go to the first in your config.

No model has its own built-in limit: a model with no match uses `noticeTokens`. The limit is never above `windowShare` of the model's context window.

Options, with their defaults:

```jsonc
{
  "plugins": [
    {
      "package": "./plugins/oathbound",
      "options": {
        "contextRules": {
          "noticeTokens": 150000,
          "windowShare": 0.6,          // above 0, at most 1
          "modelLimits": {},           // { "provider/model" or "*pattern*": tokens }
          "staleTokens": 100000,
          "cacheSeconds": 300,         // assumed prompt cache lifetime, not a measured provider value
          "providerCacheSeconds": {}   // { "provider": seconds }
        }
      }
    }
  ]
}
```

Set `"contextRules": false` to turn them off.

Limits:

- The notice depends on OpenCode's experimental `experimental.step` hook. A host that never calls it gives no notice.
- The numbers are our judgement, to be tuned from the log.
- Oathbound does not set a model-step cap. Before shipping defaults, compare capped and uncapped task runs with the [usage report](../../tools/README.md#token-usage-usage-reportcjs) and check receipts, edits, required reviews, and planted defects. The token-bearing steps in the report are diagnostic; verify the host cap separately.
- OpenCode's [warming](https://opencode.ai/docs/warming) does not extend a subagent's cache, because it skips subagent sessions. Set `providerCacheSeconds` to the provider's own cache lifetime even when warming is on.
- Automatic compaction stays as the safety net.
- If a follow-up cannot be checked, it goes through.

The [agent log](#agent-log) also gets these entries from the context rules:

| `kind` | Other fields |
| --- | --- |
| `step` | `session`, `agent`, `model`, `size`, `input`, `output`, `reasoning`, `cacheRead`, `cacheWrite` |
| `notice` | `session`, `agent`, `size`, `limit` |
| `handoff`, `notice-finished` | `session` (uses the same marker check as follow-up refusal, even without token metadata) |
| `handoff-refused` | `session`, `parent`, `agent`, `size` |
| `stale-refused` | `session`, `parent`, `agent`, `size`, `idleSeconds` |

## Differences from Claude Code

- Agent IDs are `oathbound-<role>`, not `oathbound:<role>`.
- Code Mode (`execute`) is refused for every role. For `oathbound-breaker`, configure the Playwright MCP server with the name `playwright` and `codemode: false`.
- The workflows in `workflows/` are not packaged.
- OpenCode 2.7.0 has no standalone `webfetch` tool. `oathbound-scholar` opens pages with the plugin's `oathbound_page` tool instead ([Web pages](#web-pages)).
- Oathkeeper budgets four optional children per task, including replacements, and tracks required verification separately. It allows two same-child follow-up attempts across both budgets. Explicit user, project, host, and cost limits still apply. Review the finished diff once per required role and reuse the reviewer for focused rechecks after fixes.
- `oathbound-assayer` gets no web search or page tool. Oathkeeper deduplicates its `VERIFY` questions and sends related public API questions in one numbered batch to `oathbound-scholar`. Scholar pairs each answer with official version-specific evidence and lists unverified questions by number.
- `oathbound-sentinel` has the AppSec snapshot and both audit checklists in its generated prompt, even if you exclude the separate `appsec-reference` skill. For review-required or unlisted IDs, Sentinel keeps supported findings as `[CWE-UNVERIFIED]` with partial coverage until the parent can confirm the mapping from MITRE.
- `oathbound-scholar` and `oathbound-breaker` can only `read`, `grep` and `glob` inside the opened folder. Every role has the same credential checks for ordinary file paths ([File access](#file-access)).
- `oathbound-scholar` follows one research order: installed library code, listed documentation sites, the package registry, `llms.txt`, then web search. It stops when it has official evidence.
- Oathbound roles are offered only their own tools. Each prompt uses OpenCode tool names and starts with a note on those tools, and a refused call lists them. MCP tools are offered only as described in [MCP tools](#mcp-tools).
- The package does not provide RTK output filtering.
