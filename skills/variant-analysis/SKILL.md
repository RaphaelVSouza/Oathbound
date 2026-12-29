---
name: variant-analysis
description: >-
  After one bug or vulnerability with an understood cause, search the codebase
  for other places with the same root cause. Use when asked whether a known
  defect happens elsewhere. Not for discovering unknown bugs.
---

# Variant Analysis

Start only from one known instance whose cause you understand. If the cause is still unclear, use `diagnosing-bugs` first. For an open-ended audit, use `sentinel` or `assayer`.

## Process

1. **State the root cause** as a rule that can be proven wrong for a given place: "<input or state> reaches <operation> without <required condition>". Describe the cause, not the symptom or the variable names.
2. **Write a search that finds the known instance.** If it misses that one, the search or the rule is wrong.
3. **Widen one dimension at a time:** other names, wrappers, call shapes, sinks, languages or layers. Search the whole repository, not only the module where the bug appeared, and see what each change adds.
4. **Stop** when a further widening returns mostly noise.
5. **Read every candidate in context**, including callers and guards. Give one verdict with `path:line`: **confirmed**, **not affected** (name what protects it) or **undetermined** (name what is missing).
6. **Report** the rule, the searches run, the verdicts, and what was not covered: excluded directories, generated or vendored code, dynamic dispatch, other repositories.
7. **Propose a regression guard** (test, lint rule, type or shared helper) that would catch the next instance.

Do not fix variants outside the agreed scope without asking. A search with no further hits does not prove there are none.
