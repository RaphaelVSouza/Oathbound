---
status: Proposed
date: 2026-12-29
decision-makers: [Raphael Vieira]
---

# 0032 - Ask OpenCode subagents to hand off instead of stopping them at a context limit

## Context and Problem Statement

A subagent in the OpenCode plugin ([ADR-0029](0029-opencode-plugin-port.md)) can grow a long context, and a follow-up to a large idle session can arrive after its prompt cache has expired. How should Oathbound limit both without cutting work off?

## Decision Drivers

- Reliability falls as input grows.
- Do not stop a subagent in the middle of an item.
- Let users tune the limits for their models.

## Considered Options

| Option | Outcome |
| --- | --- |
| An advisory handoff notice, plus refusal of stale follow-ups | Chosen. |
| A hard stop at the token limit | Rejected. It can cut work off mid-item. |
| Rely on automatic compaction only | Rejected as the only measure. It remains the safety net. |

## Decision Outcome

We will apply context rules to `oathbound-*` subagents, on by default.

- At the limit, the subagent gets a notice: finish if nearly done, otherwise complete the current item and reply with a `HANDOFF` report. It is given once, and again only after a compaction.
- A follow-up from the parent to an idle child that answered the notice with `HANDOFF` is refused until a compaction, whatever its size or cache age, so the handed-off work goes to a fresh subagent.
- A follow-up from the parent to an idle child that is above a size threshold and past the assumed cache lifetime is refused, so the parent starts a fresh subagent.
- At most two continuations per task is instruction text in `oathkeeper`. The plugin does not enforce it.
- The limit can be set per model by exact `provider/model` name or a `*` pattern. Every model without such an entry uses `noticeTokens`, 150,000 by default.
- The plugin option `contextRules` tunes the limits or turns the rules off.

The rationale is our judgement. [Chroma's context rot report](https://research.trychroma.com/context-rot) finds that reliability falls as input length grows. [Anthropic's harness design article](https://www.anthropic.com/engineering/harness-design-long-running-apps) reports that a newer model needed no context resets where an earlier one did. We therefore use a notice rather than a forced stop. The numeric limits are also our judgement, taken from neither source, and are to be tuned from the agent log.

### Consequences

- **Good:** work can move to a fresh subagent at an item boundary.
- **Bad:** the notice is advisory and the subagent may ignore it.
- **Bad:** the notice depends on OpenCode's experimental `experimental.step` hook. A host that never calls it gives no notice.
- **Bad:** the cache lifetime (`cacheSeconds`) is a chosen default, not a measured provider value, so a follow-up can be refused while the cache is still warm, or allowed after it expired.

### Confirmation

`test/opencode-context.test.cjs` covers the rules.

## References

- [ADR-0029](0029-opencode-plugin-port.md)
- [Usage](../opencode/README.md#subagent-context-rules)
