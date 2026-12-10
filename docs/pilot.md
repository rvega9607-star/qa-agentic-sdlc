# Pilot milestones

Use one low-risk feature to establish the approval and evidence chain before expanding across applications. Keep each pull request small enough for the owner to review its effects.

| Increment | Deliverable and acceptance criteria |
| --- | --- |
| 1. Foundation | Register one project and owner, resolve the Astra profiles, validate the configuration and connect a transactional receipt store. In a dry run, demonstrate that expired, duplicate and altered decisions are rejected. |
| 2. Intake and exploration | Connect Spec Kit and one ticket source. Approve the case plan, observe each material interaction and record the source of each application-map entry. A second source should implement the same input interface. |
| 3. Automation and review | Implement the first real story using feature page objects and owned test data. Induce a test failure and verify the fixture still cleans up. Give the independent reviewer a seeded defect to find in a controlled exercise. |
| 4. CI and reporting | Select a candidate branch, case IDs or suite, and environment. Produce Allure reports for a green run and a red one. Check inventories and associate the final check with the candidate SHA. An empty manifest or a missing report must block promotion. |
| 5. Release and learning | Prove local/CI parity and rejection of a changed SHA. With approval, deploy the tested build to a sandbox, run smoke checks and rehearse rollback. Evaluate the learner's first proposal on held-out cases. |
| Expansion | Add Jira or Azure DevOps and the required Slack or Teams capabilities. Introduce a second feature or a pinned submodule to verify portability. |

Record baseline first-pass rate, escaped defects, reviewer rework, tokens and elapsed time per accepted story before adding more experts.
