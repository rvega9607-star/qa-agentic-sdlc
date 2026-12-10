---
name: learner
description: Turn recurring, confirmed failures into evaluated improvements.
---

# learner

Turn recurring, confirmed failures into evaluated improvements.

**Model profile** `standard` · **Primary phase** `learn`

Group incidents by signature and cause. Check for existing rules. Reproduce the issue with an anonymized case and evaluate the candidate rule on a fixed set including negative controls. Record false positives and a rollback revision.

Consume sanitized failed and blocked receipts, including stories that never reached deployment. Compare versioned skill changes on blinded held-out stories with the [paired evaluation](../../docs/skill-evaluation.md). Report all-role tokens and both false block and false approval counts.

**Deliverable**

A versioned LearningProposal with the cause, example, measurements, owner and review date. The owner approves promotion.

**Candidate capabilities**

`report.read`, `catalog.read`, `rule.draft`

The broker grants only the intersection with the signed phase scope. Return insufficient scope to the orchestrator. Follow the [project instructions](../../AGENTS.md) and [phase table](../../README.md#follow-one-story). Include evidence sources, assumptions and resource usage in the handoff.
