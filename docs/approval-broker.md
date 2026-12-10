# Run the local approval broker

The broker implements the orchestration receipt store on a single machine. Independent host processes share one SQLite file. The host verifies the owner's Ed25519 signature, current phase and parent receipt. Every connector operation has a signed ID, exact arguments, destination and budget. The broker uses Node 24's built-in SQLite support and runs offline with synthetic adapters.

## Establish the trust boundary

1. Create a private directory outside the checkout on a local filesystem. Grant only the broker's OS identity access, including access to SQLite's journal files. On Windows set the directory ACL. Restrict backups and use the host's storage encryption and retention controls.
2. Start the trusted host with a pinned owner ID and public key from its protected configuration. Keep the owner's private key on the approval device. Never accept the owner key, clock, adapter registry, database path or grant policy from a worker.
3. Register a separate adapter per supported operation or narrowly scoped tool. Its grant checker intersects the approved role, project, tenant, environment, resource and current provider permissions. File, browser and command adapters also enforce approved file roots, network origins after redirects and named command arguments at execution. Provide workers only an authenticated callback bound to their assigned receipt. Keep the database, host API, credentials, filesystem and shell outside their OS sandbox.
4. Start one stream per project/story lifecycle with an owner-approved foundation receipt. The stream ID is included in the signed manifest. Every subsequent receipt names the previous receipt returned by the broker. Provision a clean stream for a new release after the previous one has merged.

## Register and run a phase

Define a `BrokerManifest` with the stream ID, ordinary-effect budget, last permitted cleanup time, and approved actions. Each action names the adapter, destination and exact JSON arguments. An action ID can apply once per receipt. Distinct approved repetitions need distinct IDs and budget. Set `optional` only when an accepted result can legitimately omit the action. Use a provider-specific resource ID for each fixture and pair its seed and cleanup at the same destination.

Present the artifact and manifest to the owner. Compute `scopeSha256` with `manifestDigest(manifest)` and sign `approvalBytes(envelope)` on the approval device. A change to the action order, type, arguments, quota or cleanup deadline requires a new signature. Arguments are stored as submitted in the private database. Keep credentials and private tracker contents in dedicated stores and use opaque references in the manifest.

```ts
const broker = new LocalApprovalBroker(databasePath, {
  ownerId,
  ownerKey: registeredPublicKey,
  adapters: approvedAdapters,
  permits: checkProtectedProjectGrants,
});
try {
  const receipt = broker.register(envelope, signature, manifest);
  const result = await dispatchApproved(envelope, signature, registeredPublicKey, broker, {
    async applyExact(grantedReceipt) {
      // This example is a foundation phase containing one approved operation.
      await broker.invoke(grantedReceipt, 'read-synthetic-catalog');
      return 'accepted';
    },
  });
  await logPrivateResult(receipt, result);
} finally {
  broker.close();
}
```

The host supplies the variables and adapter implementations. The dispatcher verifies the signature and the broker atomically claims the stream. A competing process returns a conflict. On registered actions, the broker resolves arguments from the private manifest. Each external operation receives a stable idempotency key. A synthetic example and a two-process exercise are in [the broker tests](../checks/broker.test.ts).

After case approval, use `broker.casePlanAnchor(stream).casePlanHash` as the signed review manifest's `casePlanHash`. On a successful independent review the broker saves the signed request digest and verified verdict digest. For each pull request, local run, CI run, health decision and merge, read `broker.reviewAnchor(stream)` in the trusted host. Set the manifest's `reviewReceipt` and `casePlanHash` to its recorded receipt and plan digest before owner approval. A changed candidate SHA, story revision, case plan or review receipt blocks that grant. When the workflow returns to intake, case design, exploration or authoring, a new independent review is required. A change to the scope format also requires new signatures for affected stages.

For phases that need additional trusted evidence, subclass `LocalApprovalBroker` or compose a `ReceiptStore` whose methods are explicitly bound to the broker. Implement the dispatcher's phase-specific resolvers using protected storage. Examples include a current manual plan, its approved case index, review artifacts, the actual SHA returned by the merge provider, and independently verified release evidence. The local broker cannot establish those facts by itself.

## Expiry, revocation and cleanup

Every new operation reserves its idempotency key in a durable transaction just before dispatch. Expiry or host-side `revoke(receipt)` stops future ordinary reservations. Already-reserved operations can complete while a revocation is arriving. To interrupt provider work already in flight, implement cancellation and reconciliation in the adapter.

Seed and cleanup share a receipt-specific ownership key for their exact destination and resource. The adapter must enforce that ownership on the target and verify deletion or absence before reporting success. Cleanup can run after ordinary expiry or revocation, within the signed cleanup window, using the existing resource lease. The broker denies a cleanup request before confirming its seed. Outstanding allocations and unknown effects block phase completion. If cleanup authority expires, the owner must authorize a bounded operational recovery with the provider and reconcile the original run. Do not reset the database to clear an orphan.

## Recover interrupted operations

1. Fence the old worker and wait until the provider can give a definitive result. Inspect `status(receipt)`. Call the host-only `reconcile(receipt)` when a crashed process left an active receipt.
2. Call `recoverEffect(receipt, actionId)`. Its adapter looks up the original operation key. A confirmed effect is recorded as applied. A definitively absent effect is recorded as absent. An uncertain result remains pending. Some providers cannot answer that query. Keep the receipt blocked for owner-led reconciliation in that case.
3. Complete owned cleanup and record the affected outcome. If lookup confirms an earlier cleanup never applied, the host may invoke that same cleanup ID inside the signed cleanup window. Its original idempotency and ownership keys stay fixed. A subsequent business action needs its own authenticated owner decision.
4. On phase completion, the broker records any learning incident and the stream transition in one transaction. A learner can consume `incidentsAfter(cursor)`, retain its cursor and deduplicate by receipt. After an accepted merge the registered final verification and deployment receipts must match the returned final commit.

If the provider completed a merge but its final SHA could not initially be confirmed, fence the old worker and mark the original receipt for reconciliation. The host may call `recoverMerge(receipt, signedMergeActionId)` for a required, previously reserved merge operation. Configure the read-only `BrokerHost.confirmMerge` to look up the original operation at the provider and current protected branch head. It must check the repository, destination branch, approved PR and parent candidate associated with the supplied action, receipt and idempotency key. A matching result advances the original receipt to final local verification exactly once. A moved branch head or unknown provider operation keeps the release pending. The broker never submits a second merge. `mergeAnchor(stream)` exposes the completed original receipt, project, parent candidate and actual merged SHA to the final evidence host.

Run `node --test checks/broker.test.ts` to verify a normal phase, competing claims, unsigned scope changes, action quotas, revocation, expiry and interrupted-effect recovery. Use a transactional database service and equivalent conditional updates when moving to multiple hosts. Provider credentials, operational recovery, alerting and authentication of a remote worker endpoint remain project deployment responsibilities.
