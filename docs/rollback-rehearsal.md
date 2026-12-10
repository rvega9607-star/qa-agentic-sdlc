# Rehearse promotion and rollback in synthetic QA

Run the rehearsal from the repository root with Node 24.12 or later in the 24.x line:

```sh
node --test checks/sandbox-release.test.ts
```

The two tests create private temporary SQLite databases, generate three ephemeral Ed25519 key pairs and operate on one local synthetic tenant. A build is an immutable JSON fixture with a version, health status and welcome text. No credentials or remote service are required. Exit zero means the approved promotion and rollback worked and the rejected candidates left the prior digest intact.

## What the operator can verify

1. The rehearsal starts from the built-in healthy baseline and stages a candidate by content digest. The protected host anchors the final merge and collects separately signed local and CI reports from the evidence journal.
2. An owner signature over a `deploy` envelope permits one `release.apply` action at `local/synthetic-qa`. Its arguments bind the currently deployed digest, candidate digest and completed merge receipt. The adapter checks the active grant, immutable candidate, current branch head and final-epoch evidence before changing the pointer.
3. The provider reads the newly selected fixture and checks its health value and welcome result before committing. The pointer and operation receipt are written in the same SQLite transaction. A failed smoke leaves the prior deployment intact.
4. A separate owner signature over an `observe` envelope permits one `release.rollback` action. The parent receipt and action anchor identify the original promotion. The current digest must still be the one promoted and the restoration target must be that promotion's recorded predecessor. The provider verifies the restored smoke before committing the rollback.
5. Reopen the provider and look up the original operation by its idempotency key. A confirmed operation remains recorded after rollback. Replaying a previously completed promotion leaves the restored build in place.

The negative cases exercise missing or failed final evidence, a changed branch head, an invalid signature, the wrong original deployment, an unrelated restoration target and an unhealthy candidate. Inspect the failed assertion and the original target digest before changing any fixture expectation.

## Wire the synthetic adapter to a protected broker

The runnable rehearsal uses an explicit trusted release port, signed owner envelopes and the actual `EvidenceJournal`. A supervised host can register the same [adapter](../src/sandbox-release.ts) in its broker adapter map under `release.apply` and `release.rollback`.

- Allocate a private directory per project and repository. SQLite keeps immutable staged content, the deployed digest and provider operation receipts in that directory.
- Resolve `activeGrant(operationKey)` from protected, currently active broker state. Return the owner signature, envelope and exact broker manifest. The operation key is the digest of the JSON pair containing the receipt and action ID. Keep the adapter and its grant resolver outside agent sandboxes.
- Restrict the broker host's grant checks to the configured project, owner, synthetic destination, exact role and phase. Promotion uses the `deploy` phase. A separately approved rollback uses `observe` immediately after the original deployment. A stale rollback requires a new owner decision and reconciliation.
- Resolve `currentHead()` and the release catalog independently of the candidate. For `releaseProof`, require the accepted merge receipt for that project, candidate and story stream, then call `EvidenceJournal.verifiedReleaseInputs(project, target, requiredIds, mergeReceipt)`. The fixture target uses the `synthetic-qa` environment. Hold the supervised host's per-target lock through final verification and effect application.
- Ordinary workers receive only a scoped action ID. Use the broker's recovery path to look up an interrupted operation. Keep private SQLite files, reports and keys outside Git.

Production deployment remains a separate project integration. This adapter exercises the local promotion pointer and deterministic smoke contract. A real environment needs its own immutable artifact registry, health probes, provider identity and rehearsed recovery.
