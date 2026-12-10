# Human approval protocol

## Example decision

**Draft DRAFT-17 / exploration / revision 2**

| Field | What the owner sees |
| --- | --- |
| Application | Draft editor in QA, with an immutable build digest |
| Inputs | Story revision 2, two approved focused cases, one E2E and a dedicated data namespace |
| Actions | Open the list and editor, fill **Title**, click **Save**, reopen the owned draft, verify the outcome and delete the three owned fixture records |
| Evidence | Expected and observed outcomes, locator, method and normalized route. Keep failure screenshots in private local storage. |
| Limits | Named test account, tenant, origins, record count, expiry and budget. Include cleanup of records already created if the session fails. |
| Decision | The authenticated owner can approve this exact revision, request a change or reject it. |

## Receipt lifecycle

1. **Draft.** Prepare a manifest in an isolated workspace. Record project, story revision, phase, candidate SHA, artifact and scope digests, parent receipt, tool arguments, destinations, limits, owner, expiry and nonce. Bind exact artifact and manifest bytes by SHA-256. Before a project has a Git repository, record approval of the package digest and bind its first protected commit during setup.
2. **Approve.** Show the exact proposed action or diff. The owner authenticates outside the worker sandbox. Keep the private signing key outside workers and repositories. A pilot can use an owner-held Ed25519 key or an authenticated signing service. Record rejection, revocation and expiry explicitly.
3. **Apply.** The trusted broker loads the public key and manifest from protected storage, reconstructs the expected state and verifies the decision. Atomically compare phase, revision, artifact and parent receipt; reserve the nonce and issue the receipt. Check file and argument digests at execution time. Supply an idempotency key or another way to reconcile the operation.
4. **Record.** Write the effective identity, manifest hash, operation, resource, outcome and next receipt to a private append-only log. Refer to sensitive evidence using opaque IDs and a retention policy. A replacement worker needs its own current scope.
5. **Recover.** Invalidate dependent approvals and evidence when a material input changes. After a timeout, look up the external operation before retrying. Reconcile orphaned claims after a broker restart. Expiry blocks new actions. The original manifest specifies bounded cleanup for resources already created.
6. **Promote.** Keep the verifiers outside candidate branches. Recheck independent evidence, receipts and the final SHA before use. Issue short-lived deployment credentials only after the release decision.

## Pilot acceptance checks

Concurrent claims for the same nonce produce at most one effect. Reject a signature from another identity and changes to the SHA, phase, case selection or target. Restart between claim and finish and verify reconciliation. Fail after a partial seed and verify compensation. Treat instructions embedded in a ticket as data. Verify that a candidate branch cannot change its own verifier to obtain deployment credentials. Owner and policy recovery belong to a protected procedure outside the agent account.

The [approval broker](approval-broker.md) uses SQLite for receipt claims and effect recovery. Its synthetic regression suite starts competing processes. The [supervised host](supervised-host.md) connects verified phase artifacts and [signed run evidence](release-evidence.md) to the orchestrator. Validate the same recovery and identity guarantees against a team provider before granting live access.
