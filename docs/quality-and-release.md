# Test quality and release verification

## Design cases around risks

Select one to six focused scenarios and one E2E per story. Count existing coverage toward the plan. A parameterized table with 30 distinct behaviors still represents 30 scenarios. Browser or project combinations are execution entries; retries and framework policy tests do not consume story slots. Rank scenarios by impact, likelihood and gaps in existing coverage. State the failure each case could catch. Move exhaustive combinations to unit or contract tests where appropriate. Escalate uncovered risk or split the story when the cap is too small.

For DRAFT-17 the plan covers blank-title validation, save confirmation and reopening an edited draft from the list. Capture an observable pass criterion for each. Consider role, accessibility, API contract, mobile and browser risks when relevant. If exploration exposes a product defect, preserve the expected and actual behavior for owner review.

## Page objects and data ownership

Use feature pages for navigation and user actions, components for shared widgets, test-scoped fixtures for data ownership, an API client for setup and cleanup, and specs for business assertions. Prefer accessible roles, labels or agreed test IDs. Keep browser contexts isolated and use web-first assertions. Verify persistence by reopening the record where the story requires it. Extract an operation when multiple tests exercise it in the same way. Fixed sleeps, forced clicks, shared mutable data and mocking the part of the system under test can hide defects.

Register each owned resource before its first effect, or use an idempotency key that can recover an allocated ID. Namespace data by run, worker, case and retry. Maintain a private ownership journal. Handle partial creation, cancellation, timeouts and lost responses. Clean up in reverse dependency order with idempotent operations and verify absence. A scoped TTL collector handles worker termination and alerts on orphans. A cleanup failure blocks the run.

## Validate local and CI evidence

1. Pin the toolchain, browser, lockfile and Actions revisions. Use the same entry point with typed arguments on a clean workstation and in CI. Record both the QA commit and the application build digest. Fix relevant flags, timezone, dataset version and configuration. Allocate isolated data namespaces and check that the app build stays stable during each run.
2. Dispatch from a protected workflow. Select the target branch, exact SHA, environment and case selection. Resolve the branch ref and reject drift from the approved commit. Expand a story, smoke, regression or explicit ID selection into immutable catalog IDs. Compare with `playwright test --list` and reject missing, repeated or empty selections. Pass user input as validated arguments.
3. Check out without persisting credentials. Install from the lockfile. Run `tsc --noEmit`, ESLint with zero warnings and Playwright rules, `prettier --check`, contract and policy tests, clone detection against a reviewed baseline, a secret/path scan and review for duplicate behaviors. Track false positives. A failed required check blocks promotion.
4. Preserve the test exit status and teardown results. Write Playwright JSON and Allure results to a fresh run directory. Generate a report even for failed runs using an always-run reporting job. Reconcile selected, discovered and executed cases by ID, project, shard and attempt. Reject missing or inconsistent outcomes, disallowed attachments, failed cleanup and truncated reports. Only the required release selection can establish eligibility.
5. Emit the required GitHub check for the **candidate SHA** using a trusted App or broker. Fetch the workflow identity, actor, job, run attempt, conclusion, SHA and report digest from trusted sources. For local evidence, require a registered workstation attestation covering the manifest and results. The core's comparator accepts evidence after these authenticity checks.
6. Require clean local and CI results for the same SHA, build digest, environment, selection, configuration and toolchain. All required cases must pass on the first attempt with valid reports and cleanup. A diagnostic run may use traces, retries or repeat-each to learn about a failure. Re-review a fix and rerun both lanes. If a merge, squash or rebase produces a different SHA, verify that SHA before deployment. Promote the tested build digest.
7. Obtain separate approvals for merge, deployment and observation. Verify the deployed build, critical journey and error rate during an agreed observation window. On failure, prepare the rollback action and digest for the owner. Send results only to approved destinations.

## Measure pipeline health

| Metric | Calculation or decision |
| --- | --- |
| First-pass rate | Required case/project entries that pass on attempt zero divided by expected entries, including missing cases in the denominator |
| Recovered failures | Fail-then-pass cases with identical build and inputs divided by executed cases; investigate the cause before assigning it to a flaky test |
| Report integrity | Reconciled case/project/attempt entries across the catalog, Playwright and Allure |
| Data hygiene | Created, removed and orphaned resources by run and tenant; an orphan blocks promotion |
| Duplication | Review new code clones separately from cases testing the same risk, action and outcome |
| Infrastructure | Median and p95 duration, cancellations, runner failures, empty results and time to detect an intentional failure |
| Agent cost | Tokens and cost per accepted story, interpreted alongside escaped defects, rework and false positives |

A first-pass rate below 90% triggers priority triage in the proposed pilot. Every required failure already blocks promotion. Inject a controlled failure and prove that the CI run stays red while Allure still reports it. Keep aggregate history in project-private storage with explicit retention. Evaluate proposed improvements against anonymized incidents, negative controls and held-out cases. Record owner approval and the previous revision for rollback.

## Git privacy and ownership

Keep .qa-private outside the index and artifact publication paths. Check ignored paths with `git check-ignore -v`, then inspect `git ls-files` and the staged diff for previously tracked material. Give secret rotation or history repair its own plan if exposure occurs. Protect workflows, policy, role cards, ignore rules, .gitmodules, configuration and CODEOWNERS.

In a single-maintainer setup, require a PR, passing checks and an authenticated owner decision. GitHub does not accept the author's own native approval. If a separate GitHub App opens the PR, the owner may also give native review. Verify the repository's plan and visibility before relying on environment reviewers. Keep deployment credentials behind the broker when those controls are unavailable. Administrative bypass is never release evidence.
