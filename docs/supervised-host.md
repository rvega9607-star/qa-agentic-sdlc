# Run a supervised project

Use `createSupervisedHost` as the application entry point for agent work. Its public methods are `prepare(draftId)` and `apply(draftId, ownerSignature)`. The existing local intake CLI remains an operator command for explicitly supplied files. Keep that CLI, the approval service, raw storage, credentials and unrestricted commands outside worker sandboxes.

## Connect one project

1. Provision a private, persistent directory for the [approval broker](approval-broker.md) and a **separate database file** for the [evidence journal](release-evidence.md). Pin the owner identity and independent workstation, CI and reviewer identities. Configure the host clock, the approved Astra model for orchestration and the maximum reasoning profile for coding and review.
2. Implement `SupervisedResolvers` against protected stores and providers, outside the candidate checkout. `draft` returns the proposed phase envelope and exact action manifest. `candidate` resolves the actual project, story revision and current candidate. `grant` maps a role to a provisioned identity, model profile and allowed signed action IDs. A role name from a worker never determines its privileges.
3. Supply a trusted worker transport. Launch the assigned model with the configured identity and reasoning level in its isolated runtime. Map its tool interface exclusively to the supplied `invoke(actionId)` callback. Reject unsupported profiles. Limit filesystem and network access outside the worker. A JavaScript function within the host process is suitable only for trusted test doubles. The host cannot sandbox arbitrary JavaScript running in its own process.
4. Supply the remaining source-of-truth resolvers as each phase requires them. The accepted case artifact contains the source criteria and plan. The review resolver returns the independent review and exact candidate expectations. Manual planning resolves the accepted case list, build, feature and workspace plus approved per-case fixture IDs and their signed seed and cleanup actions. A protected release catalog resolves the required IDs and immutable target. Fail closed when a provider, identity or artifact is unavailable.
5. Supply `withTargetLock` from the protected scheduler. It must serialize competing approval/evidence/release operations for the same project and candidate across all running host instances. A simple in-process serial queue is suitable only for a single-process operator pilot. Apply provider-side conditional writes with the approved SHA or resource version when supported. A trusted approval cannot make a provider's non-atomic read and write atomic.

## Prepare, approve and apply

```ts
const supervised = createSupervisedHost(options);
const draft = await supervised.prepare(draftId);
// Display the exact scope, artifact revision, phase, destinations, quotas and expiry.
// The owner signer lives outside both the host worker transport and candidate jobs.
const signature = await authenticatedOwner.sign(approvalBytes(draft.envelope));
const result = await supervised.apply(draftId, signature);
```

The host independently resolves the draft again on application. The signature covers the recomputed manifest digest. At review, the loader inserts the accepted case-plan hash from broker history. For PR, local, CI, health and merge phases, it also binds the accepted independent review receipt. The owner sees those bindings before signing. A changed or stale input requires another owner decision.

During exploration and authoring, the host resolves the case plan by its accepted digest through `caseArtifactByHash`. It checks that the manual plan has the same digest and exactly the accepted ordered case IDs before provisioning a worker. During independent review the read-only worker task includes `requestHash` from the signed review request and `receipt` from the broker. The reviewer signs its verdict over both values. The host obtains the finished verdict from the protected review store after the worker returns.

Each worker receives a scoped task containing public phase metadata, its identity and approved action IDs. A worker requests one action at a time. The host resolves destination, arguments, tool and data ownership from the signed scope and checks the candidate before invocation. The broker reserves the effect, applies its idempotency key, and enforces current grants. A worker that returns with an outstanding operation fails reconciliation. Adapter output reaches a worker only through `filteredResult` for the exact completed effect. That resolver must read a redacted result already captured by the trusted adapter. It must never issue another provider action.

Exploration first obtains an approved feature map, then dispatches the manual tester per case. Workers request an approved seed by its action ID. The host registers its exact resource ID with the fixture ledger before the broker applies the effect. Automatic cleanup invokes its matching signed action and checks absence through the trusted tenant-scoped resolver. The coder can request a specific verified case using an approved ordinary `manual.read-case` action with a JSON `caseId` argument. Register a host-controlled adapter for this alias. Its broker invocation records the authorized read and the host returns the integrity-checked case record to the coder. Workers never receive raw file paths, a broker, signing key, database or arbitrary fixture adapter.

## Verify a release

All local and CI phases register the approved ticket before running a worker. `runIdentity` must allocate or retrieve an authoritative provider run ID and attempt. A trusted `signedCompletion` independently verifies that run's actual report, target and identity and returns the original report bytes, typed evidence and lane signature. A lost result leaves a pending record. A clean worker reply cannot make failed evidence eligible.

The protected store resolves merge results and the actual protected branch head. The broker saves the accepted merge receipt and merged SHA. Final registration and eligibility derive an immutable evidence epoch from that durable receipt. This applies **even when the merge SHA equals the tested PR SHA**. Both final lanes must sign tickets for this epoch. Pre-merge or unrelated later green evidence cannot substitute for them. Unresolved failures and pending runs against the same target remain visible. A superseded protected head blocks final verification and deployment. Merge and deploy require a mandatory `merge.apply` or `release.apply` action respectively and the host checks release evidence immediately before its approved effect.

The core provides the host, durable broker, fixture verification and signed journal. Live Jira, ADO, model-provider and GitHub trust adapters are project-specific. Rehearse with synthetic data, then one approved read-only tenant and a sandbox application before enabling external writes. Keep provider credentials, tenant identifiers and report bytes in private storage.

## Verify the host locally

```sh
node --test checks/supervised-host.test.ts checks/evidence.test.ts
```

The smoke drives owner-signed phases through the actual SQLite broker, applies a scoped synthetic effect, creates and removes an owned fixture, persists the verified manual reference, and rejects an invalid signature, a superseded candidate, an unauthorized action and an expired worker callback. The evidence suite covers the separate post-merge verification epoch.
