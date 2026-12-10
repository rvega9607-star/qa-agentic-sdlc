# Project integrations

## Register a project

Configure a project ID, the owner's verified GitHub login and numeric ID, permitted repositories, canonical story source, tenants, environments, allowed origins, fixture contracts, case catalog, build identity, models, budget and notification destinations. The example starts with empty targets and production disabled. Reject unknown command aliases. Keep revocable OAuth identities or environment-specific service credentials in the host secret store.

## Normalize incoming stories

The [local intake guide](source-intake.md) documents the implemented import formats. The table below also describes capabilities expected from future live connectors, such as resolving provider links and attachments.

| Source | Fields and processing | When to invalidate the snapshot |
| --- | --- | --- |
| Spec Kit | Read spec.md, plan.md, tasks.md, the constitution and relevant contracts or data models when present. Extract actors, stories, acceptance criteria, error cases, dependencies and ambiguities. Treat implementation tasks as design evidence. | A source file or a referenced contract changes |
| Jira Cloud | Discover the Rovo MCP tools and project fields. Map issue key, structured description, configurable acceptance criteria, allowed attachments and dependencies. Keep the provider revision or updated timestamp and a normalized content hash. | A relevant field, dependency or attachment changes |
| Azure DevOps | Read the project, work item type, ID, revision and fields by reference name. Normalize HTML descriptions and acceptance criteria to structured text. Resolve allowed links. | A revision or a required relationship changes |
| Other platforms | Implement the TypeScript StorySource interface. A consented, versioned JSON snapshot works for an offline pilot. | The provider change token or snapshot hash changes |

When sources disagree, present both references, the disputed behavior and one question for the owner. Record the decision and authoritative revision. Preserve meaning and order when parsing. Exclude active content and restrict private comments and attachments to the approved scope.

## Tool access and browser interactions

| Adapter | Capabilities to discover | Scope of an approval |
| --- | --- | --- |
| Playwright MCP | Navigation, accessibility snapshots, click, fill, select and sanitized network observations | Origins, environment, test account, permitted actions and effects, case IDs, expiry and quotas |
| Repository / Spec Kit | Read feature code, specifications and contracts | Allowed paths at an immutable revision |
| Jira / Azure DevOps | Read or update work items, links and comments | Project, operation, IDs, fields and approved diff |
| Slack | Search permitted context or send an approved message | Channel, recipients and final text hash; use the receipt to deduplicate retries |
| Teams | Tenant-enabled MCP tools or a project adapter using the appropriate Microsoft Graph delegated permission | Tenant, exact chat or channel, identity and content; discover effective tools and consent during onboarding |
| GitHub | PRs, checks, status, merge and release | Repository, base, head SHA, operation and protected policy; use separate identities for privileged actions |
| Command runner | Named installation, quality, Playwright, Allure and cleanup commands | Binary and typed arguments, working directory, environment, network, owned data, time and resource limits |

A single exploration decision may cover all ordinary clicks and fixture operations listed in the manifest. An action that changes account, origin, recipient or effect requires a revised scope. Discover each MCP server's tool list, schemas, host and effective OAuth privileges before enabling it.

Use a temporary browser profile, private session storage, a dedicated test tenant and network egress controls that also apply after redirects. Browser settings alone cannot enforce this boundary. Where Teams or Slack supports an approved UI fallback, keep it within the same action and destination scope. Use a dedicated test profile.

## Build a feature map

Index features, routes and dependencies. For each interaction record the actor, input, accessible role, action, state before and after, sanitized method and route template, expected outcome, and source/build revision. A DOM snapshot can establish a visible state change. Attributing that change to a specific variable requires source evidence linking the handler and mutation, or approved instrumentation. Label inferences and unanswered questions explicitly.

Give each expert the index and the relevant feature map. Delegate cross-feature dependencies using their smallest useful contract. Revalidate dependent entries when a selector, contract or build changes. The pilot defaults of two concurrent feature experts and two diagnostic iterations per approval are adjustable. Compare input/output tokens, tool calls, cost, review findings and time per accepted story against a single-agent baseline using the same stories.

## Extend with modules

A module declares its feature ID, version, requested capabilities, adapters and suites. Keep feature page objects and fixtures with their module. Enable modules in project configuration. External code may be packaged as an npm workspace or pinned Git submodule in `vendor/<feature>`. Review the URL, commit, .gitmodules and gitlink changes. In CI, initialize only approved submodules at expected SHAs. Run extension code outside the approval service. Include contract tests, namespaced IDs, installation steps and rollback instructions.
