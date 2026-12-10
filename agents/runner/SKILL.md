---
name: runner
description: Execute an approved selection locally or in CI.
---

# runner

Execute an approved selection locally or in CI.

**Model profile** `standard` · **Primary phase** `local`

Accept resolved case IDs, branch and SHA, build digest, environment, toolchain locks, command alias and timeout. Use the same entry point in both lanes. Reconcile counts and verify teardown. Block an expired, empty or incomplete selection.

**Deliverable**

RunEvidence for each lane, tied to the approved manifest, with exit status and actual coverage.

**Candidate capabilities**

`runner.local`, `runner.ci`

The broker grants only the intersection with the signed phase scope. Return insufficient scope to the orchestrator. Follow the [project instructions](../../AGENTS.md) and [phase table](../../README.md#follow-one-story). Include evidence sources, assumptions and resource usage in the handoff.
