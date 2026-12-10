# Playwright and CI reference setup

The pages, fixture and three sample specs describe the [synthetic DRAFT-17 story](../examples/story.json). UI labels and endpoints are illustrative. Replace them with observations from an approved manual run against your test environment.

## Fixture contract

The sample creates a draft with a client-selected ID. The fixture API must enforce resource ownership on every request. When the application allocates its own IDs, use an idempotency key, a way to recover the ID and an ownership journal. Add scoped TTL reconciliation for interrupted runs. Verify both deletion and absence.

## Toolchain for a pilot

Pin Node 24, TypeScript, @types/node, @playwright/test, allure-playwright, the Allure 3 CLI, ESLint, typescript-eslint, eslint-plugin-playwright, Prettier and the team's clone detector. Include a compatible TypeScript config loader for ESLint when required, such as jiti. Review compatibility and licenses. Commit the lockfile and record the runner image, browser and binary versions. Use `npm ci` and the same project-local executables in local and CI lanes. The core policy checks in the repository root use Node built-ins.

## Protected dispatcher

The [proposed dispatch interface](workflows/qa.yml.proposed) is outside the active workflows directory. Before enabling it, implement the protected reusable workflow, receipt issuer and verifier, transactional storage, sandbox, egress policies, privileges and project-specific deployment command. Run candidate code in a job without write or OIDC credentials. The broker and check publisher use a separate trusted identity.

## Allure evidence

Create a fresh directory per run and generate the report from that directory with the pinned CLI. Generate a readable report for failed tests as well. Raw Playwright JSON and Allure data may contain parameter values, titles, stacks and paths. Publish a regenerated report that includes only approved case IDs, counts, durations and categories. Keep screenshots, videos, traces and raw reports private according to the manifest.
