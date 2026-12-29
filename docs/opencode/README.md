# OpenCode

Experimental Oathbound plugin for OpenCode 2.7.0. The design is in [ADR-0029](../adr/0029-opencode-plugin-port.md).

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

## Permissions

The plugin never edits your configuration. Your own rules still apply to the Oathbound agents. If they deny skills by default, allow the ones you want, for example:

```jsonc
{ "action": "skill", "resource": "oathkeeper", "effect": "allow" }
```

Skill IDs are the directory names in the installed `skills` folder. The commit skill is `git-commiter`.

## Models

Agents inherit the parent session's model. To choose per tier (`sonnet`, `haiku`) or per agent, add an entry with options:

```jsonc
{
  "plugins": [
    { "package": "./plugins/oathbound", "options": { "models": { "sonnet": "provider/model", "haiku": "provider/model#variant" } } }
  ]
}
```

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

## Differences from Claude Code

- Agent IDs are `oathbound-<role>`, not `oathbound:<role>`.
- Code Mode (`execute`) is refused for every role. For `oathbound-breaker`, configure the Playwright MCP server with the name `playwright` and `codemode: false`.
- The workflows in `workflows/` are not packaged.
- OpenCode 2.7.0 offers no `webfetch` tool to these roles: page fetching is part of Code Mode, which they are refused. `oathbound-scholar` can search the web but cannot open a page.
- The package does not provide RTK output filtering.
