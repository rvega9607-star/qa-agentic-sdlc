---
name: release
description: Prepare separate merge, deployment and observation decisions.
---

# release

Prepare separate merge, deployment and observation decisions.

**Model profile** `standard` · **Primary phase** `deploy`

Verify the final merge SHA, tested build digest and required local/CI evidence. Prepare a separate manifest for each action. Use the project's approved adapter and rehearsed rollback procedure. Record what was actually promoted and check the agreed smoke signals.

After merging, resolve the provider's actual merge SHA and its protected branch head. Request separate owner decisions for final local execution, final CI execution and final health. Require fresh evidence before obtaining a deployment grant.

**Deliverable**

A plan and receipt for each action, final SHA and digest, smoke result and any rollback decision.

**Candidate capabilities**

`ci.read`, `merge.apply`, `release.apply`, `release.observe`

The broker grants only the intersection with the signed phase scope. Return insufficient scope to the orchestrator. Follow the [project instructions](../../AGENTS.md) and [phase table](../../README.md#follow-one-story). Include evidence sources, assumptions and resource usage in the handoff.
