---
name: appsec-reference
description: >-
  Reference data for application security findings: CWE IDs with their MITRE
  mapping status, CVSS v4.0 nomenclature and severity bands, certainty and
  refutation criteria, and dependency and CI workflow checks. Use when assigning
  a CWE ID, severity or certainty to a vulnerability finding, or when auditing
  code for security issues. Not for general code review.
metadata:
  verified-on: "2026-11-24"
  extended-on: "2026-12-29"
---

# AppSec reference

Reference data for classifying vulnerability findings. It does not define an output format: the calling agent's contract does.

## CWE IDs

Cite only IDs whose MITRE "Vulnerability Mapping" status is ALLOWED or ALLOWED-WITH-REVIEW, never DISCOURAGED or PROHIBITED. For an ID not listed here, check its page (https://cwe.mitre.org/data/definitions/<id>.html); if you cannot, do not cite it and record that in GAPS. Never state a mapping status from memory.

REVIEW means ALLOWED-WITH-REVIEW: read the mapping notes on the MITRE page before citing the ID.

Status checked on 2026-11-24:

| Area | CWE | Title | Status |
| --- | --- | --- | --- |
| Injection | 78 | Improper Neutralization of Special Elements used in an OS Command | ALLOWED |
| Injection | 89 | Improper Neutralization of Special Elements used in an SQL Command | ALLOWED |
| Access control | 639 | Authorization Bypass Through User-Controlled Key | ALLOWED |
| Access control | 862 | Missing Authorization | REVIEW |
| Access control | 863 | Incorrect Authorization | REVIEW |
| Cryptography and secrets | 312 | Cleartext Storage of Sensitive Information | ALLOWED |
| Cryptography and secrets | 798 | Use of Hard-coded Credentials | REVIEW |
| Configuration and exposure | 209 | Generation of Error Message Containing Sensitive Information | ALLOWED |
| Configuration and exposure | 918 | Server-Side Request Forgery | ALLOWED |
| Data handling | 22 | Improper Limitation of a Pathname to a Restricted Directory | REVIEW |
| Data handling | 502 | Deserialization of Untrusted Data | ALLOWED |

Added rows, status and titles checked on 2026-12-29 against CWE 4.22:

| Area | CWE | Title | Status |
| --- | --- | --- | --- |
| Injection | 79 | Improper Neutralization of Input During Web Page Generation | ALLOWED |
| Injection | 94 | Improper Control of Generation of Code | REVIEW |
| Injection | 611 | Improper Restriction of XML External Entity Reference | ALLOWED |
| Injection | 943 | Improper Neutralization of Special Elements in Data Query Logic | REVIEW |
| Injection | 1336 | Improper Neutralization of Special Elements Used in a Template Engine | ALLOWED |
| Access control | 306 | Missing Authentication for Critical Functionality | ALLOWED |
| Access control | 352 | Cross-Site Request Forgery | ALLOWED |
| Access control | 732 | Incorrect Permission Assignment for Critical Resource | REVIEW |
| Cryptography and secrets | 295 | Improper Certificate Validation | ALLOWED |
| Cryptography and secrets | 319 | Cleartext Transmission of Sensitive Information | ALLOWED |
| Cryptography and secrets | 327 | Use of a Broken or Risky Cryptographic Algorithm | REVIEW |
| Cryptography and secrets | 532 | Insertion of Sensitive Information into Log File | ALLOWED |
| Configuration and exposure | 601 | URL Redirection to Untrusted Site | ALLOWED |
| Configuration and exposure | 942 | Permissive Cross-domain Security Policy with Untrusted Domains | ALLOWED |
| Data handling | 434 | Unrestricted Upload of File with Dangerous Type | ALLOWED |
| Data handling | 915 | Improperly Controlled Modification of Dynamically-Determined Object Attributes | ALLOWED |
| Data handling | 1321 | Improperly Controlled Modification of Object Prototype Attributes | ALLOWED |
| Availability and state | 367 | Time-of-check Time-of-use (TOCTOU) Race Condition | ALLOWED |
| Availability and state | 770 | Allocation of Resources Without Limits or Throttling | ALLOWED |
| Availability and state | 1333 | Inefficient Regular Expression Complexity | ALLOWED |
| Supply chain | 494 | Download of Code Without Integrity Check | ALLOWED |
| Supply chain | 506 | Embedded Malicious Code | REVIEW |
| Supply chain | 829 | Inclusion of Functionality from Untrusted Control Sphere | ALLOWED |
| Supply chain | 1104 | Use of Unmaintained Third Party Components | ALLOWED |
| Supply chain | 1357 | Reliance on Insufficiently Trustworthy Component | REVIEW |
| Supply chain | 1395 | Dependency on Vulnerable Third-Party Component | REVIEW |

Do not use CWE-285 (Improper Authorization): MITRE marks its mapping DISCOURAGED. Use 862 or 863. Also DISCOURAGED, never cite: 200, 269, 287, 330, 345, 400.

The MITRE pages for 22, 798, 862 and 863 label the status ALLOWED but describe or note it as allowed with review; treat them as REVIEW.

## CVSS v4.0

CVSS measures the severity of a vulnerability, not organizational risk. Never judge risk from a score alone: pair it with finding certainty and the exploitation condition.

Nomenclature: CVSS-B (Base), CVSS-BT (Base + Threat), CVSS-BE (Base + Environmental), CVSS-BTE (Base + Threat + Environmental). Always state which one a score is.

Qualitative severity bands: LOW 0.1-3.9, MEDIUM 4.0-6.9, HIGH 7.0-8.9, CRITICAL 9.0-10.0.

When no score is computed, write "not scored", assign the label from the impact on confidentiality, integrity and availability and from the exploitation precondition, and state that basis in CONDITION.

## Finding certainty

- CONFIRMED: reproduced, or demonstrated in the code read, with cited evidence.
- LIKELY: plausible path without proof of exploitation.
- POSSIBLE: depends on context or configuration not seen.

This is the proof level of one finding. It is not the agent's overall CONFIDENCE.

## Refute before reporting

1. Restate the claim in one sentence.
2. Name the entry point and the privilege the attacker starts with.
3. Trace the path from source to sink.
4. Look for the strongest reason the claim is wrong: a guard, a caller constraint, a framework default.
5. Drop it, lower its certainty, or report it. Severity is independent of certainty.

## Dependencies and supply chain

Read [references/supply-chain.md](references/supply-chain.md) when the scope includes a dependency manifest, a lockfile or vendored code. Essentials: compare manifest and lockfile; check new or changed packages, lookalike names, non-registry sources, missing integrity hashes, install scripts and unpinned versions. Do not query the network, install packages or run package managers. Without advisory output supplied by the main session, record advisories as unassessed in GAPS and mark coverage partial; never state CVEs, maintainer counts or version status from memory.

## CI workflows

Read [references/ci-workflows.md](references/ci-workflows.md) when the scope includes a CI workflow, a reusable action or a file that steers an agent running in CI. Essentials: privileged triggers that run untrusted code, attacker-controlled expressions inside `run:`, broad `permissions`, secrets reachable by untrusted code, unpinned third-party actions in privileged jobs. State what the attacker needs; report only, never edit CI.

## Secrets

Report a hardcoded secret with path, line and CWE only. Never print, quote or log the value.

## Maintenance

Statuses and bands are a snapshot. Re-verify them when MITRE publishes a new CWE release or FIRST revises CVSS, and update the dates above.
