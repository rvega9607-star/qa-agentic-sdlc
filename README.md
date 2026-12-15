# QA Agentic SDLC

A TypeScript reference implementation for QA teams that use agents to turn a user story into tested release evidence. The project owner approves each phase. A signed decision is tied to the exact draft, commit and permitted actions.

**Try the policy tests first.** They run offline with synthetic data, a durable approval broker, private per-case evidence and independent release signatures. The [browser pilot](docs/qa-pilot.md) runs a real Playwright suite against a loopback app, reconciles its results with Allure and exercises a controlled failure. The [supervised workflow](docs/supervised-workflow.md) explains how a team connects its own tenant, signing identities, agents and deployment adapter.

## Use the plugin

[Install QA Agentic SDLC in Claude, ChatGPT or Codex](docs/plugins.md) to plan cases, draft Playwright tests, review a diff, investigate CI failures or identify the next human decision. Try the example with one retry and one missing case. The plugin works offline with sanitized inputs. [Connect your QA MCP server](docs/plugins.md#connect-the-shared-qa-server) to inspect workflow status and request a single supervised action or headless issue sync. Your host verifies human approvals.

## Quick start

Use Claude, ChatGPT or Codex? [Connect the shared QA MCP server](mcp/README.md) to check cases and CI results, then link your supervised host or headless issue controller when the team is ready.

Already using Playwright? [Add the advisory or enforcing review to an existing GitHub Actions job](docs/playwright-action.md).

Use Node.js 24.12 or later in the 24.x series. The core checks use only Node.js built-ins.

```sh
git clone https://github.com/rvega9607-star/qa-agentic-sdlc.git
cd qa-agentic-sdlc
npm run test:policy
```

The suite includes a rejected signature after a change of scope, two concurrent submissions of the same approval, a report missing an expected case, and a signed deployment request without independent test evidence.

Try one story with a ticket and a specification:

```sh
npm run intake -- --jira examples/intake/jira.json --spec examples/intake/spec.md
```

The sample produces a private draft with two criteria traced to both sources. Use [source intake](docs/source-intake.md) for all seven source combinations, [installation and deployment](docs/deployment.md) for a repeatable installation and rollback, and the [readiness audit](docs/readiness-audit.md) for what is ready to pilot. The offline intake CLI reads files explicitly passed on its command line. Live MCP connections and project configuration belong to the supervised runtime.

## Follow one story

The [sample story](examples/story.json) asks an editor to update a draft title. It gives the team two focused cases and one end-to-end case. The first checks that a blank title shows an error and preserves the old value. The second checks the save confirmation. The E2E reopens the edited record from the list and verifies that the new title persisted.

| Phase | Agent | What the owner reviews and what comes back |
| --- | --- | --- |
| Foundation and intake | Orchestrator, spec validator | Approve the source, revision and access scope. Receive a normalized story with testable acceptance criteria and outstanding questions. |
| Case design | Case designer | Choose **1–6 focused cases plus exactly one E2E** per story. Review links to existing coverage and the residual risk. |
| Manual exploration | Feature expert, manual tester | Approve the build, account, origins, interactions and test data. Receive expected vs. actual results, locators, application effects and cleanup evidence. |
| Script creation | Coder | Review a proposed TypeScript patch with page objects, fixtures, assertions and documentation linked to case IDs. |
| Independent review | Reviewer | Examine code and docs against the original story. Blocking findings return to the coder for a new review. |
| Commit and pull request | PR steward | Review the exact files, diff, commit message and destination before publishing the PR. |
| Local and CI execution | Runner | Approve each run against an exact commit, application build, environment and case selection. Collect independent evidence from each lane. |
| Failure diagnosis | Diagnostician | Review a bounded experiment or repair. A confirmed product defect returns to the owner. A test fix goes back through review and both runs. |
| Pipeline health | Pipeline health agent | Reconcile the selected cases with Playwright and Allure by case, project and attempt. Missing results, retries or failed cleanup block promotion. |
| Merge, deploy and observe | Release agent | Approve each action separately. A changed merge SHA requires fresh local and CI evidence before deploying. Observe the approved smoke checks and prepare rollback if needed. |
| Learning | Learner | Review a proposed rule or fixture change, its evaluation against past incidents and negative controls, and its rollback revision. |

The [manual handoff](examples/manual-handoff.json) shows what the tester passes to the coder. Its status is blocked because the sample has no observed run. The [page objects](reference/tests/pages/draft-page.ts), [fixtures](reference/tests/fixtures/drafts.ts) and [test scripts](reference/tests/specs/drafts.spec.ts) illustrate how an approved handoff becomes automation.

## Adapt the workflow to a project

1. Start with one feature and a test environment. Copy [the example configuration](config/project.example.json) to the ignored path `config/project.local.json`. Set the owner, story source, permitted origins, build identity, test catalog and token budget. Keep credentials in the host's secret store.
2. Give the orchestrator its own Astra profile. Use independent maximum-reasoning instances for coding and review. Other roles default to the lower-cost profile. Confirm model availability and reasoning settings with the provider during onboarding.
3. Implement the [TypeScript interfaces](src/ports.ts) for your sources and features. Provide the receipt store and approved executor required by the [orchestrator](src/orchestrator.ts). Start with Spec Kit or one issue tracker before adding other connectors.
4. Run one supervised story end to end. Confirm that a rejected scope, a failed test, missing Allure evidence and an orphaned fixture all block release. Establish an independent local attestation and a trusted CI identity before supplying deployment credentials.

| Project guide | Use it for |
| --- | --- |
| [Agent instructions](AGENTS.md) and [role skills](agents/) | Model routing, handoffs, tool privileges and failure handling |
| [Supervised workflow](docs/supervised-workflow.md) | Runtime setup, phase contracts, signed review, final-SHA release checks and project onboarding |
| [Team adoption](docs/team-adoption.md) and [onboarding](docs/team-onboarding.md) | Choose a solo, small, medium or corporate approval policy and check whether your project is ready to use it |
| [QA browser pilot](docs/qa-pilot.md) | Run a selected story locally or from GitHub Actions, inspect private Allure results and rehearse failure |
| [CI Markdown reports](docs/ci-reports.md) | Download the run and attempt summary, find failed case IDs and job steps, and check Allure and fixture cleanup |
| [Code quality](docs/code-quality.md) and [skill evaluation](docs/skill-evaluation.md) | Reproduce the compiler, lint, format and clone checks, and compare expert and baseline trials |
| [Human approval protocol](docs/gates.md) | Drafts, signatures, expiry, idempotency and recovery |
| [Feature memory](docs/feature-memory.md) | Approve a redacted observation from a previous story and invalidate it when the feature context changes |
| [Reusable manual handoffs](docs/manual-handoffs.md) | Private per-case observations, indexed references and direct lookup for coding |
| [Integrations](docs/integrations.md) | Spec Kit, Jira, Azure DevOps, browser actions, messaging and optional submodules |
| [Test quality and release](docs/quality-and-release.md) | POM design, seed cleanup, local/CI parity, Allure and release health |
| [Reference setup](reference/README.md) | Dependencies and assumptions for the Playwright and GitHub Actions templates |
| [Pilot milestones](docs/pilot.md) | Small pull requests and observable acceptance criteria |
| [Primary sources](docs/sources.md) | Vendor documentation behind the design choices |

When proposing a change, identify the role or policy affected, include a reproducible example, and run the core checks. Keep recordings, credentials, real story data and raw reports outside Git. See the [repository ignore rules](.gitignore).

## License

This project is available under the [MIT License](LICENSE).
