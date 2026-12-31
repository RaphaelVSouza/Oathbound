---
status: Accepted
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

## Status Note

The rules ship on by default in the experimental OpenCode plugin. The decision-maker accepted this ADR on 2026-12-31 after a first review of the local agent log and session records. The sample is small and comes from one installation:

- **`noticeTokens` (150,000): kept.** Of 9 notices, 8 ended in a handoff and 1 finished normally. The limit is soft: one session peaked at about 296,000 tokens.
- **`cacheSeconds` (300): kept as a conservative default.** On one provider, subagent caches were still warm in 5 of 5 cases after 301 to 1,842 seconds idle, and expired in 2 of 2 after about 5,880 seconds. Other providers have no subagent data, so a longer lifetime belongs in `providerCacheSeconds`. Main sessions are not evidence here, because OpenCode can warm their caches.
- **`staleTokens` (100,000): not calibrated.** Only one stale follow-up was refused.

No capped versus uncapped benchmark was run, so Oathbound still ships no model-step cap.

## Considered Options

| Option | Outcome |
| --- | --- |
| An advisory handoff notice, plus refusal of stale follow-ups | Chosen. |
| A hard stop at the token limit | Rejected. It can cut work off mid-item. |
| Rely on automatic compaction only | Rejected as the only measure. It remains the safety net. |

## Decision Outcome

We will apply context rules to `oathbound-*` subagents, on by default.

- At the limit, the subagent gets a notice: finish if nearly done, otherwise complete the current item and reply with a `HANDOFF` report. It is given once, and again only after a compaction. All eight shipped roles get the same handoff instructions.
- `HANDOFF` must be the exact first nonblank line of the latest visible assistant response after the live notice. Blank lines before it and CRLF line endings are allowed. A mention, Markdown heading, or marker later in the report has no effect. Completion logging and follow-up refusal use the same decision, including when the reply has no token data.
- A follow-up from the parent to an idle child that answered the notice with `HANDOFF` is refused until a compaction, whatever its size or cache age, so the handed-off work goes to a fresh subagent.
- A follow-up from the parent to an idle child that is above a size threshold and past the assumed cache lifetime is refused, so the parent starts a fresh subagent.
- At most two continuations per task is instruction text in `oathkeeper`. The plugin does not enforce it.
- The limit can be set per model by exact `provider/model` name or a `*` pattern. Every model without such an entry uses `noticeTokens`, 150,000 by default.
- The plugin option `contextRules` tunes the limits or turns the rules off.
- Oathbound ships no model-step cap before calibration. Compare uncapped and capped runs on the same benchmark tasks, with comparable models, inputs, checkout and cache conditions. Verify the host cap takes effect, receipts identify incomplete work, and no edits, defects, or required checks are lost before adopting defaults.

The rationale is our judgement. [Chroma's context rot report](https://research.trychroma.com/context-rot) finds that reliability falls as input length grows. [Anthropic's harness design article](https://www.anthropic.com/engineering/harness-design-long-running-apps) reports that a newer model needed no context resets where an earlier one did. We therefore use a notice rather than a forced stop. The numeric limits are also our judgement, taken from neither source, and are to be tuned from the agent log.

### Consequences

- **Good:** work can move to a fresh subagent at an item boundary.
- **Bad:** the notice is advisory and the subagent may ignore it.
- **Bad:** the notice depends on OpenCode's experimental `experimental.step` hook. A host that never calls it gives no notice.
- **Bad:** the cache lifetime (`cacheSeconds`) is a chosen default, not a measured provider value, so a follow-up can be refused while the cache is still warm, or allowed after it expired.

### Confirmation

`test/opencode-context.test.cjs` checks all generated role prompts and the shared handoff decision for follow-ups and completion logs. Its fixtures cover misplaced markers, responses without token data, and completed compaction.

## References

- [ADR-0029](0029-opencode-plugin-port.md)
- [Usage](../opencode/README.md#subagent-context-rules)
