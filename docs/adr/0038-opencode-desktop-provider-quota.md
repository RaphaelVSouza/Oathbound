---
status: Proposed
date: 2026-12-30
decision-makers: [Raphael Vieira]
---

# 0038 - Read provider quota from an optional OpenCode companion

## Context and Problem Statement

Desktop users want to see provider usage alongside agent model settings. The separate `opencode-quota` plugin already collects usage, manages credentials and refreshes its cache. A quota source's account may differ from the account serving a model.

## Considered Options

- Keep quota in the companion UI alone. This leaves separate entry points for quota and model settings.
- Merge quota collection into Oathbound. This would give Oathbound responsibility for provider credentials and network requests.
- Display a read-only view of the companion cache in Oathbound. This keeps quota collection and model routing independent.

## Decision Outcome

Display the optional companion's cache under **Settings > Oathbound > Provider quota**. Desktop uses its existing `server-rpc` capability to call `snapshot({})` of the `slkiser.opencode-quota` RPC on the app's local server when the page first opens and when the user selects **Reload quota**. It never calls `refresh` and does not run on remote servers. There is no fallback to another quota plugin.

### Consequences

- Oathbound needs no package dependency or provider credentials for the integration. The companion is installed and configured independently on the same local server.
- The display is limited to the last snapshot read. It identifies stale data and offers a manual reload. The account scope is explained in the page.
- Quota values are informational. Failures do not change model settings, drafts, saves or routing.
- `snapshot` answers from the cache at once but may start a background refresh of due providers. The RPC offers no cache-only option, so a read can lead to provider requests on the plugin's schedule.

### Confirmation

Desktop harness tests check `snapshot`-only requests, local server selection, usage and balance rendering, loading and stale states, missing or malformed responses, and model saves during a quota failure. Verify the settings page in Desktop with the companion enabled and disabled.

## References

- [Desktop agent model settings](0037-opencode-agent-model-settings.md)
