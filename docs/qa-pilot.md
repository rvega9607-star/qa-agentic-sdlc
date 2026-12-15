# Run the synthetic browser pilot

The pilot starts a new TypeScript draft editor on a randomly assigned IPv4 loopback port. It exercises three Playwright cases, generates an Allure HTML report and verifies cleanup before it exits. The application and fixtures exist only for the lifetime of that run. It needs no account, customer data, MCP connection or application deployment permission.

## Install the reviewed tools

Use the repository's supported Node 24.12+ version in the 24.x line and Java 17 or later on PATH. Check the candidate commit and its lockfile. From the `pilot` directory run:

```sh
npm ci --ignore-scripts
npx --no-install playwright install chromium
java -version
npm run test:contracts
npm test
```

On Linux machines that need browser system libraries, install them using Playwright's documented `install --with-deps chromium` command. GitHub Actions uses that command on an ephemeral Ubuntu runner. For Windows PowerShell, use `npm.cmd` and `npx.cmd` if script execution policy requires them. An operator with an installed Microsoft Edge browser can explicitly set `PILOT_BROWSER_CHANNEL=msedge` for a local compatibility check. Local Edge and CI Chromium are different browser toolchains. Use the same pinned Chromium revision in both lanes when evaluating parity.

## Select a scope

| Case | Observable result |
| --- | --- |
| D17-C1 | Submitting whitespace shows the validation message and reopening retains the original value. |
| D17-C2 | Submitting a valid title displays the save confirmation. |
| D17-E1 | The editor opens the draft from the list, saves a new title, returns to the list and reopens the same draft under its new title. |

```sh
npm test -- --selection smoke
npm test -- --selection case-ids --case-ids D17-C1,D17-E1 --environment qa
```

The default `story` and `regression` select all three cases from the [DRAFT-17 story](../examples/story.json). `smoke` selects D17-E1. Explicit selections must be distinct catalog IDs. The supported environment is the ephemeral synthetic QA app. Each case creates one owned draft, observes it in its own browser context and verifies absence after deletion. The server independently counts allocations and removals per case and rejects other owners. A lost browser worker or an unfinished teardown blocks the run. Closing the in-memory server disposes of the pilot's own resources.

From **Actions → Synthetic browser pilot → Run workflow**, choose the reviewed branch in **Use workflow from**. Enter that same branch name, its approved full commit SHA, the selection, any case IDs and the QA environment. GitHub checks out its own immutable event commit. The manual inputs must match the event branch and SHA. A branch change before dispatch fails verification. For PRs GitHub supplies its merge-test SHA, and for pushes it supplies the published SHA. Every run uses read-only repository permissions and a fresh local application. Private tenant testing needs its own separately approved adapters and evidence.

## Verify the result and the failure path

The process exits successfully only when discovery matches the catalog selection, Playwright exits successfully, both result inventories contain exactly one first-attempt pass per case, the Allure HTML index exists, and each owned fixture was removed. The Allure reader checks the observed project, spec file, run ID and attempt. The final line gives the private result directory under `.qa-private/pilot/<run-id>/`. It contains discovery and run JSON, Allure result files, an HTML report and an aggregate summary. The workflow prints synthetic aggregate status and keeps raw report files off Git and GitHub artifacts. A GitHub-hosted runner discards its private files when the job ends. Configure a separately approved private evidence destination before using remotely retained reports for an application release.

Use the local Allure server to view the HTML. Replace `RUN_ID` with the ID printed by the completed run. From `pilot`:

```sh
npx --no-install allure open ../.qa-private/pilot/RUN_ID/allure-report
```

To observe a real failure, run:

```sh
npm test -- --selection case-ids --case-ids D17-C2 --fault-confirmation
```

The app returns an incorrect save confirmation. Expect a nonzero exit, one failed assertion in Playwright and Allure, a generated HTML report and zero remaining fixtures. The reusable `node rehearsal.ts` command checks those conditions automatically. Pull requests and pushes run that rehearsal after the ordinary green suite. For a manual demonstration select D17-C2 or D17-E1 and enable `fault_confirmation` when dispatching the workflow. That manual run should finish red.

If dependency installation fails, run the offline contract checks to diagnose selection, results and fixture ownership separately. A contract-only result establishes no browser coverage. Keep the recorded browser and Java versions, commit SHA, selection, environment and independent attestations when integrating this pilot into an application release decision.

## Check a proposed repair against a lost save

From `pilot/`, run `node persistence-gate.ts`. Gate 2 runs the candidate suite on the clean app and on an isolated app that acknowledges the save but discards the new title. D17-C2 checks the notification. D17-E1 reopens the draft and verifies its persisted title. Both cases must pass on the clean app. On the defective app only E1 must fail, on the saved-title assertion, in the first attempt recorded by both reporters. A third run uses a deliberately weakened notification-only suite to reproduce a false green. Each run verifies fixture cleanup.

The integrated GitHub check fails if the actual candidate suite misses the defect or evidence is incomplete. The downloadable CI Markdown identifies the guarantee and ties it to the tested commit and workflow attempt. The controlled weak suite is never used as the candidate. This pilot exercises one business criterion.

## Trace scripts to the source

The script declares Playwright tags through `caseDetails(source, caseId, profile)`. Preserve the provider's original PBI, US, PRU, Jira key or other canonical identifier. The source and case tags use URL encoding for whitespace and punctuation. The annotation retains the exact provider, project, key and revision. Populate the profile during case design from the feature's impact and the story's acceptance criteria.

Mark a complete user journey E2E. Mark a high-criticality core path Smoke. Mark medium/high change risk or a known defect Regression. Tags can overlap. Low-risk focused checks can have just their trace tags. Discovery and the Playwright result reader check the pilot catalog for exact tag membership. Smoke and Regression selection use that same catalog. For example, D17-E1 carries `@source:DRAFT-17`, `@case:D17-E1`, `@e2e`, `@smoke` and `@regression`.

## Where a change belongs

The pilot runs the same [page objects](../reference/tests/pages/draft-page.ts) and [owned draft client](../reference/tests/api/owned-draft.ts) that teams copy from the reference. Install the locked tools in both `quality` and `pilot`, then run `node quality/node_modules/typescript/bin/tsc --project quality/tsconfig.playwright.json` from the root. CI checks the shared code, both fixture adapters, configs, specs and negative control in the TypeScript job.

| Layer | Responsibility |
| --- | --- |
| API client | Allocate a fresh ID, create the record, confirm owner visibility, retire it in `finally` and confirm absence. Disable redirects on all fixture requests. |
| Test fixtures | Own one lease per test, bind headers to the isolated context and construct the editor and list on its page. Only the synthetic adapter initializes the editor automatically. |
| Page objects | Keep locators and UI actions on the page that owns them. Extract a component when a widget is shared. |
| Specs | Keep case tags, expected behavior and the persistence assertion visible to the reviewer. The weak control stays outside the candidate suite. |

Run `npm run test:contracts --prefix pilot` to exercise overlapping owners, an interrupted create, invisible seed, failed test, rejected cleanup and a record still visible after deletion. A hard process stop can skip JavaScript teardown. The pilot also checks the independent server count. Persistent tenants require the [fixture journal and recovery adapter](manual-handoffs.md).
