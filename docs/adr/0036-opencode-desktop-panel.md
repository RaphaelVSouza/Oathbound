---
status: Proposed
date: 2026-12-30
decision-makers: [Raphael Vieira]
---

# 0036 - Ship a read-only Oathbound panel in the OpenCode plugin

## Context and Problem Statement

The OpenCode plugin reports monitoring and context decisions through chat and optional audit logs. Desktop users need to see which subagent tasks are active, need attention, or have finished alongside the conversation.

## Considered Options

- Add a native session panel to the existing package.
- Ship a separate dashboard that reads the audit log. It needs a separate setup, lacks live session state, and depends on disk logging.

## Decision Outcome

Ship the native panel in the existing package through the experimental `./gui-experimental` export. Open it from the session's panel picker or with `/oathbound`.

- The location-scoped `oathbound-desktop.snapshot` RPC takes a session ID. It verifies the directory and workspace of the session and its Oathbound direct children. It checks the 100 most recently updated children. Each child includes its ID, agent, model, status, and optional `lastActivityAt` (the latest execution start or end in Unix milliseconds).
- Each child may also include a short, plain-text `title` from OpenCode's session metadata and one `attention` category. A tool refusal can flag a running task in the current execution. A handoff or refused follow-up can also flag an inactive task. A later execution clears older flags. Routine alerts and notices do not flag tasks.
- The server keeps the latest handoff and refusal for up to 256 recently flagged children per loaded location. Routine alerts and repeated events from one child cannot crowd out another child's flag. The server separately keeps the latest 256 incidents and returns up to 30 for older clients. Records contain only the child ID, timestamp, and incident category. Reloading the server plugin clears both sets of records.
- A payload-free `rpc.oathbound-desktop.changed` event invalidates the snapshot. Desktop also refreshes on relevant session events. Disk logging can be disabled independently.
- The board shows one card per child. **Needs attention** takes priority for flagged, failed, or interrupted tasks and shows the reason on each card. **Finished** counts successful runs and starts collapsed whenever you open the board for a session. **In progress** shows running and idle tasks, with separate labels. Missing optional fields fall back to the agent name, status, or no timestamp.
- The panel does not receive message bodies, tool results, or audit files. The child title is the description shown in OpenCode's session list. Finished cards indicate execution outcome; the conversation remains the source for deliverables and review status.
- The board is read-only: cards move as session state changes. Guidance comes from the category in the snapshot. **Open conversation** asks Desktop's tab service to navigate to the child on the same server after a click.
- **This project** adds a read-only `projectSnapshot` RPC under the same contract. It takes `{ "sessionID": "ses…" }` as a location anchor and leaves `snapshot` unchanged. It scans at most the 300 most recently updated sessions in that directory. A card requires an Oathbound child and a verified parent in the anchor's directory and workspace. The response contains at most 100 cards, with attention cards first, an optional bounded `parentTitle` on each card, and `limited: true` when the result is truncated or a parent lookup cannot be verified. An empty success is `{"children":[],"limited":false}`. An invalid or out-of-scope anchor, or a failed list, returns the `unavailable` error.
- Project scans are best-effort: updates can move sessions between pages while a scan is running. The panel batches project refresh events and keeps the last successful snapshot with a warning if a refresh fails.
- Board and compact list share the same lanes and actions. Use the compact list by default under 700 points; a user can switch layouts for the current window. Scope switches discard old results. A project's counts describe the displayed cards when the scan is limited.

### Consequences

- **Good:** OpenCode remains the source of truth for session state. Subagent policies do not depend on Desktop.
- **Bad:** The GUI API is experimental. Desktop compatibility must be checked against the installed build.

### Confirmation

- Check that the built package exports and contains the GUI manifest and entry point.
- Test snapshot location and parent filtering, bounded titles and history, and flags across execution boundaries.
- Test lane assignment, card counts, collapse and expand, older snapshots, live refresh, and scoped navigation with the GUI harness.
- Test project pagination and bounds, two parents in the same location, and exclusion of children or parents from other workspaces or directories. Test layout and scope switching, including a response that arrives after a scope switch.
- In Desktop, run Oathbound children and check card movement and readable lanes at narrow and wide widths. Open a child conversation from its card and verify that Desktop shows the correct conversation.

## References

- [ADR-0029](0029-opencode-plugin-port.md)
- [Desktop plugin API](https://opencode.ai/docs/build/plugins/gui/)
