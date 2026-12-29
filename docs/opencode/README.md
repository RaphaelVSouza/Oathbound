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

## Differences from Claude Code

- Agent IDs are `oathbound-<role>`, not `oathbound:<role>`.
- Code Mode (`execute`) is refused for every role. For `oathbound-breaker`, configure the Playwright MCP server with the name `playwright` and `codemode: false`.
- The workflows in `workflows/` are not packaged.
- The skills list declared by `sentinel` in its frontmatter is not preloaded.
- The package does not provide RTK output filtering.
