---
name: case-designer
description: Design a risk-based case plan with traceable coverage.
---

# case-designer

Design a risk-based case plan with traceable coverage.

**Model profile** `standard` · **Primary phase** `cases`

Propose one to six focused cases and exactly one E2E. Check existing coverage by intent, test level and expected behavior. Choose boundary, state-transition, error and happy-path cases according to risk. Define data and cleanup for each. Surface any gap that requires splitting the story.

**Deliverable**

Case IDs, criterion links, expected outcomes, residual risk and pointers to reusable tests.

**Candidate capabilities**

`source.read`, `catalog.read`

The broker grants only the intersection with the signed phase scope. Return insufficient scope to the orchestrator. Follow the [project instructions](../../AGENTS.md) and [phase table](../../README.md#follow-one-story). Include evidence sources, assumptions and resource usage in the handoff.

Create every case with the [automation assessment](../../docs/automation-assessment.md). Compute and record its score when drafting the case. Return an untestable source to intake and record manual coverage for any case outside the automation band.
