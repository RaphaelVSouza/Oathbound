# Example: extract layers one endpoint at a time

- **Unit:** one endpoint from the approved inventory. Inputs: current snapshot, exact route and affected files, shared dependencies, and the project's actual focused and integration test commands. Missing commands or unclear transaction ownership block execution.
- **Invariants:** preserve status, payload, errors, authorization, database effects, and the transaction boundary. Changes to these are separate decisions, not incidental refactoring.
- **Characterize:** run boundary tests against the old implementation before moving code. Cover success and relevant failure paths; add missing characterization tests and make sure they pass on the old path.
- **Extract:** move data access to the repository and business rules to the service without moving the transaction boundary. Connect the controller to the service and keep HTTP handling in the controller. If preserving transaction ownership is not possible with the agreed design, stop and escalate the decision.
- **Verify:** run the focused checks for the endpoint, then any shared-layer integration checks. A failure blocks the next endpoint; inspect or revert only the current unit as authorized. Keep endpoints with shared writable layers in sequence.
- **Resume:** record route, snapshot, last passing check with observed result, blockers and next endpoint. Revalidate the affected slice if the snapshot or its shared dependencies changed. Run the full approved suite after the batch.
