---
name: test-strategy
description: >-
  Design a test strategy and matrix for critical, complex, or legacy code.
  Use to choose the right test level (unit, integration, contract, E2E) and
  cover invariants and failure modes without brittle mocks.
---

# Test Strategy

Assume the requester is a software engineer: prioritize risk, invariants, and determinism, without repeating basic testing concepts.

1. **Map risk and invariants:** read the target code/spec and list what must not fail (business rules, contracts, persisted state, security, concurrency).
2. **Build the case matrix:** explicitly cover:
   - Minimal happy path.
   - Edges and limits (empty, null, maximum, ordering, time zone/encoding, numeric precision and sum invariants).
   - Failure modes (network/IO error, timeout, invalid input, partial failure).
   - State and concurrency (idempotency, retry, event ordering), when applicable.
   - Access and hostile or drifting inputs (missing or foreign credentials, injection strings, unknown enum or extra field from a dependency), when the code crosses a trust boundary.
3. **Choose the minimum effective level:** prefer the fastest, most deterministic level that proves actual behavior (unit -> integration -> contract -> E2E).
   - Property-based tests for round trips, parsers, normalizers, ordering and numeric ranges, using the project's existing library (a new dependency needs approval). Check that the generators reach the interesting cases and that a deliberately broken implementation fails; keep each shrunk failing case as a regression test.
4. **Avoid brittle mocks:** test observable behavior at boundaries, not private implementation details. Only isolate slow or nondeterministic external dependencies.
5. **Define validation criteria:** provide exact commands for filtered execution and what each test block proves.

To implement test-first, use `tdd`; to attack a change that is already finished, use `chaos-engineering`.
