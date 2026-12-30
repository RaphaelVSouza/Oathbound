---
status: Proposed
date: 2026-12-30
decision-makers: [Raphael Vieira]
---

# 0038 - Read provider quota from an optional OpenCode companion

## Context and Problem Statement

Desktop users want to see provider usage alongside agent model settings. The separate `oathbound-quota` plugin already collects usage, manages credentials and refreshes its cache. A quota source's account may differ from the account serving a model.

## Considered Options

- Keep quota in the companion UI alone. This leaves separate entry points for quota and model settings.
- Merge quota collection into Oathbound. This would give Oathbound responsibility for provider credentials and network requests.
- Display a read-only view of the companion cache in Oathbound. This keeps quota collection and model routing independent.

## Decision Outcome

Display the optional companion's cache under **Settings > Oathbound > Provider quota**. Desktop uses its existing `server-rpc` capability to call `quota.get({})` on the app's local server when the page first opens and when the user selects **Reload quota**. The request never asks the companion to refresh and does not run on remote servers.

### Consequences

- Oathbound needs no package dependency or provider credentials for the integration. The companion is installed and configured independently on the same local server.
- The display is limited to the last snapshot read. It identifies stale data and offers a manual reload. The account scope is explained in the page.
- Quota values are informational. Failures do not change model settings, drafts, saves or routing.

### Confirmation

Desktop harness tests check cache-only requests, local server selection, usage and balance rendering, loading and stale states, missing or malformed responses, and model saves during a quota failure. Verify the settings page in Desktop with the companion enabled and disabled.

## References

- [Desktop agent model settings](0037-opencode-agent-model-settings.md)
