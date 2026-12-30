---
status: Proposed
date: 2026-12-30
decision-makers: [Raphael Vieira]
---

# 0037 - Store Desktop agent model preferences on the local OpenCode server

## Context and Problem Statement

Oathbound supports agent and tier defaults in plugin options and named routes on the `subagent` tool. Desktop users need a native page to keep that behavior or pick a model and reasoning variant per role.

## Considered Options

- Use OpenCode's plugin storage with one preference per role. Every project on the local server can use the choice without editing configuration files.
- Store preferences in the Desktop profile. Server-side routing would not see the choices after Desktop closes.
- Update OpenCode configuration. This would require selecting a configuration file and preserving unrelated and concurrent edits.

## Decision Outcome

Use plugin storage on the local OpenCode server. Each shipped role has its own storage key. An absent key means **Auto**, which preserves existing routes, defaults and inheritance. **Manual** stores one `provider/model[#variant]` reference. The page shows the local server's catalog and offers only the chosen model's variants. Choosing **Model default** omits the variant. Failed saves leave the previous setting in effect; setting a different role does not overwrite any other role's choice.

Use native Desktop Settings and a dedicated RPC for reading and saving preferences. The client targets the app's local server. The server validates role IDs and saved model references against the available chat model catalog. A removed model or variant leaves its saved pin visible, and new calls using the pin fail with instructions to select an available model or return to Auto.

Apply manual settings to new calls through OpenCode's `subagent` tool, ahead of a named route. If the final agent definition already sets a model, including via Oathbound's `models` option, a manual preference defers to that configured model and skips the named route. The final definition does not distinguish where the model was configured, so this preserves user configuration even when both settings specify the same model. Auto keeps the existing route behavior. Explicit per-call model requests and existing child sessions keep their current behavior. Code Mode `agent()` does not go through this tool. If the server cannot tell whether a role has a saved setting, it refuses the call rather than run a different model.

## Confirmation

1. **C1:** The Desktop page lists the shipped roles; Auto is the default. Manual offers available chat models and the selected model's variants, including the model default.
2. **C2:** A saved setting is visible from another location on the same local server and survives a plugin reload. A rejected or failed save leaves the previous choice intact. Saving two roles cannot overwrite either choice.
3. **C3:** A new built-in `subagent` call uses its saved model and variant before a named route, including when no routes are configured. A model configured on the agent wins over the saved model and any named route in Manual. Auto restores current routing. Explicit call overrides, follow-ups and other roles preserve their current behavior.
4. **C4:** Unavailable models and variants produce actionable errors. Older Desktop hosts can still load the task panel if the native Settings contribution is unavailable.

Use automated server, routing and GUI harness tests for these criteria. Verify Settings navigation and a manual save through the installed Desktop build when available.

## References

- [OpenCode plugin port](0029-opencode-plugin-port.md)
- [OpenCode Desktop panel](0036-opencode-desktop-panel.md)
