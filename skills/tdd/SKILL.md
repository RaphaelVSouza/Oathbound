---
name: tdd
description: >-
  Implement new behavior test-first in a red-green-refactor loop, one behavior
  at a time. Use when the user asks for TDD or test-first development.
---

# Test-Driven Development

Use for new behavior whose expected result can be stated before the code exists.

Not for: exploratory spikes, visual styling, configuration or generated code; fixing a narrow bug (`surgical-patch`); deciding what and at which level to test (`test-strategy`).

## Loop

List the behaviors first, then take them one at a time:

1. **Red:** write one test for the next behavior through its public interface. Run it and confirm it fails because the behavior is missing, not because of a typo, import or setup error. A test that already passes proves nothing new: check it before continuing.
2. **Green:** write the minimum code that passes it. Run it together with the nearby tests.
3. **Refactor:** with everything green, remove duplication and clarify names without adding behavior. Run the tests again.

## Rules

- Never weaken, skip or delete an assertion to get green. If the expectation is wrong, say why and agree on it before changing the test.
- Do not write code that no failing test asks for.
- If a test is hard to write, treat it as a design signal about the interface before reaching for more mocks.

Report the behaviors covered, the red and green runs observed, and what remains on the list.
