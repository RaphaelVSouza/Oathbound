# Dependency and supply chain review

Read-only review of manifest and lockfile diffs. Read the diff and the files; do not install, resolve, update or execute anything.

## Checks

- New, removed or changed direct and transitive dependencies. Is each new one imported by the code, and is that need plausible for the change?
- Names that resemble a popular package: swapped, missing or extra characters, different scope or separator. A resemblance is a lead, not proof.
- Sources outside the usual registry: git URLs, tarball URLs, local paths, changed registry hosts.
- Lockfile entries without an integrity hash, or a hash that changed while the version did not.
- Install, build or lifecycle scripts added by the project or flagged by the lockfile.
- Unpinned or widened version ranges where the project pins.
- Manifest and lockfile out of step, or one changed without the other.
- Vendored or checked-in binaries and minified code whose origin is not recorded.
- Signs of abandonment visible in the repository, such as a deprecation marker in the lockfile.

## Advisory data

The auditor does not query the network or run package managers. The main session may supply the output of an advisory audit (for example `npm audit --json`). That command sends the dependency list to the registry, so running it must be acceptable to the user.

Without that output, record advisories as unassessed in GAPS, with coverage partial when dependency review was in scope. Missing data is neither a risk nor a clean result. Never state CVEs, maintainer counts, or whether a version is deprecated or vulnerable from memory.

With it, report what the supplied data says, name its source, and check whether the affected code path is used.
