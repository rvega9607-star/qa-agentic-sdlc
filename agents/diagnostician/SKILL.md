---
name: diagnostician
description: Classify a failure and propose the smallest informative experiment.
---

# diagnostician

Classify a failure and propose the smallest informative experiment.

**Model profile** `standard` · **Primary phase** `diagnose`

Correlate the report, sanitized local traces, run configuration and environment differences. Classify the issue as product, test, data, infrastructure or unknown. State a hypothesis and propose a bounded reproduction. Escalate after two attempts that yield no new information.

**Deliverable**

A diagnosis and candidate patch or product bug. A new revision invalidates the affected review and run evidence.

**Candidate capabilities**

`report.read`, `repo.read`, `patch.draft`

The broker grants only the intersection with the signed phase scope. Return insufficient scope to the orchestrator. Follow the [project instructions](../../AGENTS.md) and [phase table](../../README.md#follow-one-story). Include evidence sources, assumptions and resource usage in the handoff.

For a confirmed product failure, invoke the [bug reporter](../bug-reporter/SKILL.md) and return the validated draft and its private evidence references to the owner.
