# Reuse feature observations across stories

A second story about drafts can start from the route, button and HTTP outcome observed in a previous story. The feature expert receives one approved case at a time. The manual tester still explores every case in the new plan. The coder needs the current story's verified packet, and local and CI runs still need new evidence.

## Enable a feature

1. In the protected manual resolver, set `plan.scope.memory` to an object containing an opaque `tenant` and a SHA-256 `contractHash` of the reviewed feature contract. Use the same scope at authoring. The execution `contextHash` must include persona, flags, data policy, redaction policy and browser settings. Keep secrets and customer identifiers out of these values.
2. For exploration, set `manifest.featureScopeHash = featureScopeHash(plan.scope)` before signing. Import the helper from [manual-memory.ts](../src/manual-memory.ts). The host compares the signed hash to the protected plan and checks the feature and source against `reviewedStory`. A team deployment also checks its enrolled tenant and environment. Omit both memory settings to retain the existing workflow.
3. Run the first authorized exploration. The verified private index now records the feature hash and eligible case IDs. The broker records the reference on completion. The host exposes only successful, finished and unrevoked explorations. The observation stays in the [private handoff store](manual-handoffs.md). No second copy of case text is needed.
4. For a later exploration, use `broker.featureHistory(project, featureScopeHash(plan.scope))` on the protected operator side. It returns up to ten recent opaque references by default, with a hard limit of 50. Choose an exact source and an automation-eligible case from its approved plan. Display that selection with the draft. The history never goes to the worker.

## Approve one lookup

Register a protected audit adapter for `feature.read`. Its only job is to record the authorized operation idempotently. The host retrieves the verified case internally. Include one ordinary action per requested case in the new exploration manifest and account for each in `maxEffects`. Grant its ID exclusively to the feature expert.

```ts
const action = {
  id: 'recall-save',
  tool: 'feature.read',
  kind: 'ordinary',
  destination: approvedPrivateNamespace,
  argsJson: JSON.stringify({
    receipt: selected.receipt,
    indexHash: selected.indexHash,
    caseId: 'C1',
  }),
};
```

Use the trusted tenant classifier and current human approval policy. The existing team policy applies its strongest quorum to an unregistered capability. Mark the action optional only when starting from scratch is acceptable. A required read must deliver the hint before mapping can finish. A failed lookup returns a fixed error to the worker. The host blocks mapping even if the worker catches that error and reports success. Never follow a changing latest reference after approval.

The worker receives the schema version, case digest and a maximum of 64 observed steps within 16 KiB. The projection includes route template, action, locator and optional HTTP method, path template and status. The host reapplies the project redactor. Expected results, actual values, recipes, state references, evidence IDs, filenames and credentials stay outside the hint. Treat all strings as untrusted data. Recheck each relationship against the current story and application.

## Invalidation and rollback

| Change | Effect |
| --- | --- |
| Story key, revision or plan | A new exploration may request a hint. A coding packet from the previous story fails validation. |
| Tenant, project, provider, source project, feature, build, environment, contract or execution context | The feature hash changes. Start with fresh observations. |
| Failed or incomplete exploration, missing cleanup proof, modified index or altered case | The read fails. Preserve the failing evidence for investigation. |
| Withdrawn source | Revoke its receipt in the broker. The source drops from discovery and future reads. Apply the project's private retention policy to the original index, observations and ledger. |

Disable future reuse by omitting the enrollment fields and read actions from **new** approved plans. Finish or reconcile active receipts under their original scope. Keep the original plan and its verification profile for authoring. Existing offline records and legacy verified handoffs remain outside feature discovery.

Run `node --test checks/feature-memory.test.ts checks/supervised-host.test.ts` on Node 24. The supervised test exercises two signed story streams with separate fixture lifecycles and revokes the original source.
