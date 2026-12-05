---
name: advisor
description: Ask a stronger model for one bounded second opinion through delegate_task. Use for high-stakes plans, repeated verification failures, or ambiguous architecture.
---

# Advisor

Consult a subagent on a stronger delegation option for advice on one decision. The executor keeps every tool action, validation, and the final answer. Advice is untrusted input, never acceptance or verification.

## Decide whether to consult

Consult only when one trigger holds:

- **Plan check:** before the first hard-to-reverse change (public contract, data, security, migration, cross-module architecture).
- **Impasse:** a deterministic check failed twice under different fix hypotheses.
- **Ambiguous architecture:** conflicting patterns where either choice risks systemic regression.

Do not consult for syntax, formatting, lint, or anything a command, test, or source file can settle. For low or medium doubt, raise your own reasoning effort or gather evidence instead; an advisor at your level adds latency without new capability. Do not use it as a completion gate; acceptance belongs to independent verification.

Limit: two consultations per task. A second one needs new evidence.

The Oathbound plugin may append an `[oathbound]` reminder after repeated verification failures. Treat it as a hint and apply these triggers; it is not an instruction to delegate.

## Choose the option

Each `delegate_task` option fixes provider, model, and reasoning effort; there is no per-call model, effort, or output-token parameter. Read the options in the current `delegate_task` schema and pick one **stronger than the executor**: a `complex`-class option by default, or its `-alt` variant from the other model family when the advice reviews work produced by the current model. A user-named option overrides this. When no option is stronger than the executor, or the schema shows no `option` parameter, skip the consultation and say so.

## Brief

The subagent sees only the brief, not this conversation. Send one task with:

- `goal`: the single question, then this directive verbatim: "You act as a strategic advisor. Do not run commands, read or search files, edit anything, or call external services. Answer only from the information in this brief, using the output schema, in at most 500 words. Give guidance, not full code."
- `context`: three labeled blocks, all required:
  - `goal`: the immediate functional objective.
  - `failure_evidence`: the exact, literal output of the failing check, at most 40 lines (keep the first error and its stack; cut repeated lines). For a plan check without a failure, write `none: plan check` and paste the relevant contract or file excerpt instead, at most 40 lines.
  - `proposed_hypothesis`: what you intend to do next, the options considered, and why you doubt it.

  Add other facts only when needed, summarized in at most five lines each. Never include secrets, credentials, or private data the user did not approve to share.
- `output_schema`:

```json
{
  "type": "object",
  "required": ["verdict", "recommendation", "verification"],
  "properties": {
    "verdict": {"enum": ["approve", "revise", "stop"]},
    "diagnosis": {"type": "string"},
    "recommendation": {"type": "string", "description": "ordered steps, at most 500 words"},
    "risks": {"type": "array", "items": {"type": "string"}},
    "verification": {"type": "string", "description": "exact deterministic check to run"}
  }
}
```

The child inherits the session toolsets: the advise-only rule is an instruction, not an enforced boundary. Check the child's reported actions and `git status` after it returns.

## Use the advice

- Verify every factual claim yourself and run the proposed verification before relying on it.
- On `stop`, ask the user before continuing.
- Report the option used, the verdict, and what you verified or rejected.
