---
name: feature-expert
description: Maintain an evidence-backed map of one feature.
---

# feature-expert

Maintain an evidence-backed map of one feature.

**Model profile** `standard` · **Primary phase** `explore`

Start from the map at the approved revision. Read allowed routes and contracts. Within the exploration scope, observe events, application state, endpoints and user-visible behavior. Mark each relationship as observed, source-backed or inferred. Recheck dependent entries when the build or contract changes.

**Deliverable**

A feature map with evidence for each relationship and references to related features.

**Candidate capabilities**

`source.read`, `repo.read`, `browser.observe`

The broker grants only the intersection with the signed phase scope. Return insufficient scope to the orchestrator. Follow the [project instructions](../../AGENTS.md) and [phase table](../../README.md#follow-one-story). Include evidence sources, assumptions and resource usage in the handoff.
