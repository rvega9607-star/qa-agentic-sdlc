# Evaluating the QA workflow for an organization

This project is a self-hostable TypeScript workflow for teams that want a trace from each approved requirement to independently verified release evidence. The synthetic pilot is reproducible. Comparative performance, customer onboarding time, cost savings and production reliability need measurements from representative deployments.

## Choose a profile

Choose by who can approve work and what resources the agents can touch. Headcount alone does not determine the policy.

| Profile | Typical operating model | Approval policy |
| --- | --- | --- |
| Solo | A maintainer owns a single project and runs a scoped QA pilot. | The existing signed-owner workflow remains available. Independent code review and separate local/CI evidence still apply. |
| Small | A QA engineer and maintainer share delivery. Agents work in one QA tenant. | Routine work can use one eligible approver. Elevated actions and releases require a qualified person other than the requester. |
| Medium | Several contributors ship through a common release process. | Routine and elevated work require an independent eligible approver. Releases require distinct QA-lead and release-authority signers. |
| Corporate | QA, engineering and release operations have separate responsibilities. | Routine work requires an independent QA approver. Elevated actions require separate QA and operations signers. Merge, deployment and production effects require a QA lead and release manager. |

Start with the [team onboarding check](team-onboarding.md) and configure one project. Enroll distinct human identities in protected storage. Sign the exact phase decision, including target and policy revision. Agent or CI service identities never count toward a human approval quorum. For a distribution across organizations, give each tenant and project its own protected storage and keys.

## What competing tools establish

Reviewed December 10, 2026. The comparison uses documented capabilities. It does not establish comparative pricing, accuracy or reliability.

| Documented capability | Implication for this project | Evidence to collect |
| --- | --- | --- |
| Playwright provides planner, generator and healer agents. [Playwright Test Agents](https://playwright.dev/docs/test-agents) | Evaluate whether this workflow adds value across intake, approval, correction and release in addition to browser authoring. | Same stories and builds on each arm, outcomes judged against an independent oracle, escaped defects and reviewer rework. |
| mabl documents agentic authoring for browser, API and mobile tests. [mabl capabilities](https://help.mabl.com/hc/en-us/articles/37947539774612-Agentic-test-authoring-capabilities) | The shipped example demonstrates browser QA. API and mobile projects need their own adapters, catalogs and independently verified pilots. | Publish a reproducible supported-platform matrix when each adapter has passed an end-to-end pilot. |
| BrowserStack documents project-level access controls on supported enterprise products and role assignment for users and service accounts. [Project access](https://www.browserstack.com/docs/iaam/project-management/project-based-access-control) · [Roles](https://www.browserstack.com/docs/iaam/user-and-team-management/role-based-access-control) | Evaluate project segregation, human enrollment, operator revocation, evidence access and credential boundaries during enterprise onboarding. | Cross-project rejection, offboarding, project-specific recovery drills and signed audit export from a representative tenant. |
| GitHub environment approvals accept one eligible listed reviewer. Azure Pipelines resource owners manage checks outside pipeline YAML. [GitHub environments](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments) · [Azure Pipelines checks](https://learn.microsoft.com/en-us/azure/devops/pipelines/process/approvals?view=azure-devops) | Deploy the approval broker and team policy outside the candidate checkout. Enforce the required independent role slots there, alongside provider controls. | A change to the candidate workflow cannot alter the protected quorum or obtain production credentials. Confirm this in the actual deployment. |

## Decide whether the workflow merits adoption

1. **Small-team pilot.** Start from a clean checkout and record the time to the first reviewed story, first useful failure report and first correctly accepted story. Include the work needed to configure identities, connectors and browser access.
2. **Medium-team pilot.** Use two feature owners, overlapping stories and a changed requirement. Record duplicate coverage, first-attempt failures, time waiting for review, time to usable evidence and total cost per correctly accepted story.
3. **Corporate pilot.** Run across isolated projects with distinct human signers. Exercise personnel changes, a revoked grant, an interrupted fixture, a failed deployment and an approved rollback. Have the security and platform owners verify storage ACLs, retention, incident routing and restore performance.
4. **Compare outcomes.** Use the [paired benchmark](team-benchmark.md). Freeze the exact app candidate, story revision, suite selection, case budget and evaluation rubric. Include failures and blocked stories in cost and latency. Publish aggregate results, sample sizes and limitations when the participants approve them.

For a corporate launch, the organization's platform owner must validate its identity provider, private credential store, worker isolation, durable storage, backup/restore and incident response. The repository supplies policy enforcement and a synthetic rehearsal. Managed SSO/SCIM provisioning, multi-region availability, data residency and external compliance certification require separate delivery and verification.
