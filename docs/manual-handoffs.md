# Reuse a manual test result

An approved exploration writes one compact JSON record per case under the broker's private workspace. Give the next agent the index reference. It can retrieve the one case it needs without opening the browser, loading screenshots or reconstructing earlier conversations.

| Local path | Contents |
| --- | --- |
| `.qa-private/manual/<scope-hash>/<exploration-receipt>/index.json` | Case IDs, outcomes, cleanup status and content hashes |
| `.qa-private/manual/<scope-hash>/<exploration-receipt>/case-<case-id-hash>.json` | Ordered interactions, locators, before/after states, expected and actual results, data recipe, cleanup and optional opaque evidence IDs |

**Write path.** The orchestrator checks the signed phase decision and claims its receipt. The project's exploration adapter supplies the approved case list and an observer for each case. The core writes each sanitized record immediately, then seals the index. It returns the scope, receipt and index hash to the receipt store. A failed or blocked observation or failed cleanup stops the run. If the observer throws, completed cases remain available to the broker for recovery. An existing run directory requires reconciliation before another browser action.

**Read path.** On an approved authoring phase, the broker resolves the current plan and a previously recorded exploration reference. The core checks the index hash and complete ordered case list before handing the coder a small packet. Call `packet.readCase(caseId)` to retrieve only that case and verify its hash. The lookup is scoped to project, source and revision, feature, app build, environment, case plan and execution context. Include tenant, persona, flags, dataset and relevant browser settings in the execution context digest. A scope change, failed run or missing evidence requires a fresh decision. A read is evidence for authoring and review; the local and CI release runs still happen independently.

**Project setup.** Both adapters need access to the same broker-owned private workspace. Translate the pointers across machines using a private, access-controlled store if your workers run on different hosts. Pass pointers in the protected receipt store, never a public PR. Restrict file access to the broker service account and apply the project's retention policy there. Redact free-text fields before writing. Keep recordings, request bodies, cookies and credentials out of handoffs. The repository ignore rules already cover the entire directory.

Run `npm run test:policy` to exercise this path with synthetic observations and temporary directories.

## Verify seeded data on a supervised run

For a live exploration, the protected host sets `ManualPlan.verification` on both exploration and authoring. It includes the case IDs permitted and required to seed data, a tenant-bound fixture adapter, and the project's synchronous text redactor. Record the approved recipe, dataset, resource limits, tenant and redaction profile revision in the signed plan or context digest. The mode and seeded case selection are part of the handoff scope. Version 1 offline handoffs remain readable in offline mode. A verified plan requires its own version 2 handoff and cleanup journal.

The observer receives a scoped `CaseFixtures` handle as its second argument. Each call to `seed()` records a lease before invoking the approved creation operation. The handle returns the allocated ID so the case can act on its record. A read-only case cannot allocate resources. On exit the collector retires the owned IDs in reverse allocation order and independently verifies their absence. The observer reports `verified` for seeded cases and `not-needed` for cases with zero allocations. A conflicting claim, missing allocation or unverifiable deletion blocks authoring.

A protected host with exact tool manifests can also set `verification.resourceIds` to a mapping from each seeded case to its approved opaque resource IDs. In this mode call `fixtures.seed(resourceId)` with one of the case's IDs. An omitted ID resolves automatically when the catalog contains one ID for the case. Every catalog entry must be allocated, retired and verified before acceptance. A changed catalog invalidates the previous handoff. Without a catalog, the ledger generates the resource IDs.

The adapter implements three operations in `src/fixture-ledger.ts`.

| Operation | Provider contract |
| --- | --- |
| `createOwned({ namespace, resourceId })` | Use the broker-scoped tenant, case recipe, limits and caller-chosen ID. Enforce idempotency on the complete ownership key. |
| `retireOwned({ namespace, resourceId })` | Retire that exact owned resource. Repeated retirement is safe. Fence any earlier creation for the same ID so a delayed request cannot recreate it after reconciliation. |
| `isAbsent({ namespace, resourceId })` | Independently confirm final absence with the approved tenant identity and authoritative read. A permission failure, timeout, unknown ownership or pending write cannot confirm absence. |

The SQLite journal lives at `.qa-private/fixtures/<run-hash>.sqlite` in the broker-owned workspace. Retain it for the same period as the handoff and protect it with the host service account permissions. The coder receives allocation counts and a proof digest. The index reader checks every case against that journal while loading individual observations on demand. A provider with eventual consistency needs an adapter that waits for finality within its approved budget. Validate scope enforcement, cancellation and late arrivals against the target QA tenant before onboarding it.

After worker loss, stop the worker and reconcile its receipt. The approved cleanup worker calls `recoverManualFixtures(plan, explorationReceipt, caseId)` for each started case named in that receipt. An unverified lease stays available across restarts. Repeat cleanup under the scoped grant until absence is confirmed or budget expires. A recovered fixture does not change a failed exploration into an accepted one. A subsequent exploration requires its own decision.

The handoff projects an allowlisted record and applies the configured redactor before persistence. The core also strips URL queries and fragments on route fields and masks common credential assignments, authorization values and email addresses in text. Supply an application-specific redactor for tenant IDs, personal data and domain-specific secrets. Use opaque identifiers for case identity and raw evidence. The core rejects flagged identity fields instead of breaking provenance by rewriting them.

For a failed manual case, preserve the first observation and private media reference. Use the [bug reporter](../agents/bug-reporter/SKILL.md) when the accepted criterion confirms a product discrepancy.
