# CI workflow review

For GitHub Actions workflows and actions; apply the same questions to other CI systems. Report only: never edit CI configuration.

For every finding, state what the attacker needs: anonymous fork, any account that can open an issue or comment, collaborator, or control of a dependency.

## Checks

- **Privileged triggers.** `pull_request_target`, `workflow_run` and `issue_comment` run with the base repository's token and secrets. Check whether the job then checks out, builds, installs or otherwise executes content from the pull request or another untrusted source.
- **Expression injection.** `${{ ... }}` holding attacker-controlled text (titles, bodies, branch names, commit messages, comment text) inside `run:` or a script step is expanded before the shell runs. Passing the value through `env:` and quoting it avoids this.
- **Token scope.** `permissions` missing or broader than the job needs.
- **Secret reach.** Secrets or deployment credentials available to steps that run untrusted code, including through later steps of the same job.
- **Third-party actions** not pinned to a full commit SHA in a privileged job. Tags and branches can move.
- **Persisted data and runners.** Caches or artifacts written by an untrusted run and consumed by a privileged one; self-hosted runners that execute untrusted code and keep state.
- **Agents in CI.** An AI agent fed untrusted text (issues, comments, diffs) or reading instruction files the pull request can change, while holding tokens, write access or tools.

## Before reporting

Confirm the trigger, the actor who can fire it, any `if:` condition, environment approval or fork restriction, and what the job can reach. Repository settings are usually not visible: record them in GAPS and lower the finding's certainty.
