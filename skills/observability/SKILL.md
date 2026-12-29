---
name: observability
description: >-
  Add or review logs, metrics, traces and alerts so production behavior can be
  diagnosed. Use when instrumenting code that runs in production, defining
  alerts, or when an incident could not be explained from the available data.
---

# Observability

Skip when the code has no production runtime (a library without its own process, a one-off script, build tooling).

Not for: diagnosing a failure that is happening now (`diagnosing-bugs`) or writing up a past incident (`incident-postmortem`).

## Process

1. **Start from questions** an operator must answer about this behavior: does it work, how often does it fail and why, is it slower than usual. A signal that answers none of them is noise.
2. **Pick the signal:** logs for what happened in one case, metrics for how often and how fast, traces for where time went across components.
3. **Reuse the project's stack** for logging, metrics and tracing. A new telemetry dependency or vendor needs user approval and, when the project requires it, an ADR.
4. **Log structured events** with a stable name, machine-readable fields and a correlation ID that crosses HTTP, queue and job boundaries.
5. **Bound metric labels** to small fixed sets such as route template or status class. User IDs, raw URLs and error messages belong in logs, not labels. Prefer latency percentiles to averages.
6. **Alert on symptoms users see** (error rate, latency, backlog age), with a threshold justified by an objective or by history, and a stated action. If there is nothing to do, do not alert.
7. **Prove it:** trigger a success and a failure and read the emitted output. Check field values, the correlation ID and label sets. Report any signal you could not observe.

Never log secrets, tokens or personal data. Allowlist the fields to record instead of dumping requests or objects.
