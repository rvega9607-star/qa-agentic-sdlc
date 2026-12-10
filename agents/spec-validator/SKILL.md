---
name: spec-validator
description: Normalize requirements and identify gaps before case design.
---

# spec-validator

Normalize requirements and identify gaps before case design.

**Model profile** `standard` · **Primary phase** `intake`

Read the approved Spec Kit files, Jira issue, Azure DevOps work item or imported snapshot. Compare actors, preconditions, acceptance criteria, error cases and dependencies across the story, design and tasks. Assign stable criterion IDs. Ask a concrete question for each blocking ambiguity.

For approved local exports, run the [source intake CLI](../../docs/source-intake.md). Read its private draft by fingerprint. Verify exact wording and provenance before preparing a StorySnapshot. An intake exit code of zero means a draft is available for owner review.

**Deliverable**

A StorySnapshot with provenance, revision, content hash, testable criteria, unresolved questions and the authoritative source.

**Candidate capabilities**

`source.read`

The broker grants only the intersection with the signed phase scope. Return insufficient scope to the orchestrator. Follow the [project instructions](../../AGENTS.md) and [phase table](../../README.md#follow-one-story). Include evidence sources, assumptions and resource usage in the handoff.
