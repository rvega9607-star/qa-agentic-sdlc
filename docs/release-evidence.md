# Signed local and CI release evidence

The protected host uses `EvidenceJournal` to decide whether a specific candidate is eligible for merge or deployment. The journal records a run before dispatch, authenticates its signed results and keeps the complete history for the same project, repository, commit, build digest, environment, selection, configuration and toolchain. A new SHA gets a separate release decision.

## Configure the host

Run Node 24.12+ on a single trusted host with local persistent storage and the built-in SQLite module. Give the host a private directory outside the checkout and runner workspaces. Apply filesystem permissions appropriate to the service identity, including a Windows ACL on Windows. Back up the database consistently and protect it from restoration to an older version. Use the same database across restarts. Never run independent journal copies for a single release authority.

Configure three distinct Ed25519 public keys. The registered workstation signs local results, a trusted CI verifier signs CI results and the human owner signs infrastructure dispositions. Keep the corresponding private keys outside the candidate code and agent sandboxes. Configure an explicit positive evidence lifetime in milliseconds. The host measures freshness using the ticket registration time. An incomplete or failed run remains blocking after its lifetime expires.

CI identity verification is an adapter responsibility. For GitHub, the protected verifier obtains the repository identity, trusted workflow revision, run ID and attempt, checked-out SHA, conclusion and report bytes from trusted run metadata. It checks that the application build and intended scope match the ticket before signing the normalized evidence. A local signer likewise verifies the workstation, target build, exit status, report reconciliation and teardown. Treat the raw JSON supplied by a worker as input to verify.

## Register and attest each run

1. Resolve the trusted target and required case IDs from the approved release catalog. Both lanes must use the same target. The selection hash covers the sorted case IDs as a UTF-8 JSON array.
2. Call `journal.registerRun(project, target, requiredIds, lane, runId, attempt)` **before** allowing the job to start. It returns a unique target-bound ticket. Attempts start at 1. Register each provider rerun and every separate dispatch. A duplicate registration or missing predecessor is rejected.
3. The lane verifier independently normalizes the execution into an `Evidence` object, hashes the original private report bytes and signs the bytes produced by `evidenceBytes`. The signature binds the project, ticket, lane, run ID, attempt, target, start time, report hash, boolean gates, case IDs, outcomes and attempt counts.
4. Submit `journal.recordRun(ticket, evidence, originalReportBytes, signature)`. The host recomputes the report digest and checks the registered lane key. Submitting an identical signed completion twice is safe. Conflicting completion is rejected. The returned digest identifies the signed evidence for any later disposition.
5. If a worker disappears, reconcile with its provider. Submit a signed unsuccessful completion using the independently retrieved cancellation or failure report and `complete: false`. Keep an unknown outcome pending until it can be reconciled.

A minimal adapter for the orchestrator's `verifiedReleaseInputs` port looks like this:

```ts
async function verifiedReleaseInputs(envelope: ChangeEnvelope) {
  const { project, target, requiredIds } = await protectedCatalog.resolve(envelope);
  return journal.verifiedReleaseInputs(project, target, requiredIds);
}
```

Construct the journal once with `new EvidenceJournal(privateDirectory, { local, ci, owner, maxAgeMs })`. Each key is a Node `KeyObject` containing a public Ed25519 key. Close it during orderly host shutdown. Key rotation needs a migration plan that retains the ability to validate existing records. The initial implementation pins one key per role for a journal.

The returned evidence is a point-in-time snapshot. The protected dispatcher serializes final eligibility verification and the release decision with registration of competing runs for that target, and checks the actual deployment SHA and digest immediately before effect. The journal cannot discover a job started outside its scheduler. Configure the pilot so every eligible run enters via this host and reconcile provider run inventories before release. Run owner-approved diagnostics separately from release evidence.

For final verification, use the [supervised host](supervised-host.md). It resolves the completed merge receipt from the broker and calls `anchorMerge` once per stream. Final tickets and queries include this exact receipt. The journal requires a fresh local and CI registration after the boundary even when a fast-forward merge preserves the SHA. All pending runs and unresolved failures for the same target still block release across epochs.

## Handle failure and approve recovery

Any pending ticket, incomplete report, failed quality check, unexpected case inventory, skipped or flaky result, or test that takes multiple attempts makes its run ineligible. A later clean run alone leaves the original failure unresolved. A product or test defect goes to diagnosis, correction and a new candidate.

For a confirmed infrastructure incident, the owner reviews the original signed evidence and a reason. Sign `infrastructureDispositionBytes(ticket, signedEvidenceDigest, reason)` with the owner key and call `journal.acceptInfrastructureDisposition(ticket, reason, signature)`. The reason and decision stay attached to the failed run. Both local and CI must register **after** the disposition and pass all required cases on the first test attempt. Journal event order distinguishes these operations even when timestamps land in the same millisecond. Reapplying the identical disposition is idempotent.

The `history(project, target)` method returns lane, run ID, attempt, registration order, report digest and infrastructure disposition metadata. Original reports remain in the host's private evidence store. The journal persists normalized case outcomes and trusted signatures. Limit access and implement retention and archival at the host level.

## Verify the offline implementation

```sh
node --test checks/policy.test.ts checks/evidence.test.ts
```

The synthetic checks cover independent identities, original bytes, conflicting submissions, pending and interrupted runs, retention across restarts, rejection of malformed data, owner-only disposition, evidence lifetime and fresh runs in both lanes. Tenant credentials and live provider verification belong to the deployment adapter and require a separate pilot acceptance decision.
