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
