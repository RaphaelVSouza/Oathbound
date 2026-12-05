---
status: Proposed
date: 2026-12-04
decision-makers: [Oathbound Maintainers]
---

# 0023 - Keep Dependent Work in the Main Session

## Context and Problem Statement

The Oathkeeper triage previously required delegating edits to `smith` based on file size, repeated changes, or context length. Those signals identify possible context pressure but do not tell us whether another executor can do useful work independently. There is no budget for an Oathbound benchmark at this stage.

## Considered Options

- Keep mandatory heuristic triggers. They are simple to apply but can force a handoff even when all steps depend on the same working context.
- Default to the main session and require a stated reason to delegate. This keeps the decision in the existing triage, without introducing a new service or role.
- Add an automatic router. This adds a runtime decision layer without evidence that the existing policy needs one.

## Decision Outcome

Prefer the main session for causally dependent work. Use targeted searches, focused reads, or batched checks before delegating to isolate context. File size, repeated edits, and a long context do not trigger delegation on their own. Delegate for genuinely independent work, a concrete need to isolate context after narrowing it, or an applicable independent review or verification requirement.

Keep approval gates, delegation limits, required security and review checks, and ADR-0021 independent acceptance unchanged. If delegation is warranted, continue to use the existing adaptive model routing policy.

The primary sources below support starting with one agent, distinguishing parallelizable tasks from sequential ones, and retrieving context on demand. They motivate the policy but do not establish a performance gain for Oathbound.

### Consequences

- **Good:** The policy no longer requires handoffs based solely on file size, repeated edits, or context length.
- **Bad:** More work may remain in the main context; targeted reads and checks limit that pressure, and context isolation remains available when justified.
- **Neutral:** Roles, host permissions, model pins, and output contracts remain unchanged.

### Confirmation

Run `node --test test/agents/model-routing.test.js` to check triage parity across all seven distributed surfaces, `node --test test/build-plugin.test.cjs` to check packaging, and `node tools/audit-docs.ts` to audit documentation. These offline checks establish what ships; they do not establish model adherence or measure latency, token usage, or cost.

## References

- [OpenAI — A practical guide to building agents](https://openai.com/business/guides-and-resources/a-practical-guide-to-building-ai-agents/), Orchestration.
- [Google Research — Towards a science of scaling agent systems](https://research.google/blog/towards-a-science-of-scaling-agent-systems-when-and-why-agent-systems-work/), sequential penalty.
- [Anthropic — Effective context engineering for AI agents](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents#context-retrieval-and-agentic-search), Context retrieval and agentic search.
- [Independent acceptance verification](0021-independent-acceptance-verification.md).
- [Adaptive subagent model routing](../adaptive-model-routing.md).
