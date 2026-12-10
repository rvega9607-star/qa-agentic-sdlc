# Primary sources

Design references reviewed on December 10, 2026. During onboarding, record the installed versions, available MCP tool schemas and the date of project-specific verification. Product capabilities can vary by tenant and plan.

| Topic | Sources |
| --- | --- |
| Clarifying requirements and checking consistency across specs, plans and tasks | [GitHub Spec Kit](https://github.com/github/spec-kit/blob/main/docs/quickstart.md) |
| Test isolation, user-facing locators and web-first assertions | [Playwright best practices](https://playwright.dev/docs/best-practices) |
| Page objects and fixture lifecycle | [Page object models](https://playwright.dev/docs/pom), [Fixtures](https://playwright.dev/docs/test-fixtures) |
| Planner, generator and healer responsibilities | [Playwright agents](https://playwright.dev/docs/test-agents) |
| Retries, failOnFlakyTests, projects and test discovery | [TestConfig](https://playwright.dev/docs/api/class-testconfig), [CLI](https://playwright.dev/docs/test-cli) |
| Playwright reporting and Allure 3 generation | [Allure Playwright configuration](https://allurereport.org/docs/playwright-configuration/), [Generate reports](https://allurereport.org/docs/v3/generate-report/) |
| Manual selection and workflow event context | [Manual dispatch](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow), [Workflow events](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows) |
| Environment protection, code ownership and review | [Environments](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments), [Code owners](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners), [PR approvals](https://docs.github.com/en/pull-requests/how-tos/review-pull-requests/approving-a-pull-request-with-required-reviews) |
| Pinning, privileges and commit checks | [Secure use](https://docs.github.com/en/actions/reference/security/secure-use), [Check runs](https://docs.github.com/en/rest/checks/runs) |
| Typed linting and formatting checks | [typescript-eslint](https://typescript-eslint.io/getting-started/typed-linting/), [Prettier CLI](https://prettier.io/docs/cli) |
| Ignore rules, tracked files and submodules | [gitignore](https://git-scm.com/docs/gitignore), [Git submodules](https://git-scm.com/docs/gitsubmodules) |
| Model IDs and reasoning profiles | [Astra](https://developers.openai.com/api/docs/models/gpt-6.2-astra), [Sol](https://developers.openai.com/api/docs/models/gpt-6.2-sol), [Model catalog](https://developers.openai.com/api/docs/models) |
| Specialist context and delegation cost | [Anthropic multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system). Evaluate cost and outcomes on the team's own QA stories. |
| MCP tools, consent and client control | [MCP tools specification](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) |
| Source and browser adapters | [Atlassian Rovo MCP](https://developer.atlassian.com/cloud/rovo-mcp/), [Azure DevOps MCP](https://github.com/microsoft/azure-devops-mcp), [Playwright MCP](https://github.com/microsoft/playwright-mcp) |
| Messaging capabilities | [Slack MCP](https://docs.slack.dev/ai/slack-mcp-server/), [Teams SDK and MCP](https://learn.microsoft.com/en-us/microsoftteams/platform/teams-sdk/in-depth-guides/ai/mcp/mcp-server), [Graph channel and chat messages](https://learn.microsoft.com/en-us/graph/api/chatmessage-post?view=graph-rest-1.0) |

The six-case cap plus one E2E, mandatory Astra orchestrator, independent local and CI runs, single-owner pilot and per-phase human approvals are project policies. Token budgets, retention, triage thresholds and concurrency settings should be evaluated with pilot data.
