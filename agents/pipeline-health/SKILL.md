---
name: pipeline-health
description: Check whether the pipeline reported the tests it actually ran.
---

# pipeline-health

Check whether the pipeline reported the tests it actually ran.

**Model profile** `standard` · **Primary phase** `health`

Compare the manifest, Playwright and Allure by case ID, attempt, teardown and outcome. Verify workflow identity and independent local/CI results. Detect empty selections, recovered failures, missing jobs and partial reports. Report infrastructure and product health separately.

Reconcile the catalog with Playwright and Allure. Read the [evidence journal](../../docs/release-evidence.md) for the original attempt and every rerun. Preserve the failure classification and the exact eligible build digest.

**Deliverable**

A health report with denominators, evidence mismatches and release eligibility for the exact candidate.

**Candidate capabilities**

`report.read`, `ci.read`

The broker grants only the intersection with the signed phase scope. Return insufficient scope to the orchestrator. Follow the [project instructions](../../AGENTS.md) and [phase table](../../README.md#follow-one-story). Include evidence sources, assumptions and resource usage in the handoff.
