# Onboard a QA project

The onboarding doctor checks project metadata before a team connects real tools or enrolls approvers. A new checkout can run the offline check against the tracked synthetic example. The command reads local JSON and prints guidance. It performs no connector discovery, installation, network requests, file writes, approvals or key generation.

## First run

Use Node.js 24.12 or later in the 24.x line. From the repository root:

```sh
node src/onboarding-cli.ts
node src/onboarding-cli.ts --team small --goal offline --json
```

The example should report `configuration-checks-pass` for the offline goal. It also lists missing project-pilot settings and team enrollment requirements. This gives a new QA engineer a route through the examples before receiving access to a tenant. Try the [source intake guide](source-intake.md) and the [synthetic QA pilot](qa-pilot.md) next.

## Choose a goal

| Goal | What the doctor checks | What the operator verifies separately |
| --- | --- | --- |
| `offline` | Supported Node runtime and configured case limits of one to six focused tests plus one E2E. | Run the policy suite and import the sample source combination that matches the team. |
| `pilot` | Offline checks plus named owner, pinned agent profiles, a scoped source, permitted QA origins and tenant, build identity, branch, release selection, GitHub and browser adapters, budget limits, private reporting and disabled production effects. | Confirm actual provider model and tool availability, independently scoped worker accounts, GitHub permissions, cleanup, authenticated evidence, protected configuration and a QA rollback rehearsal. |
| `governance` | Pilot checks plus the selected solo or team approval model. For enrolled teams, the doctor validates the roster with the runtime governance module, compares its protected tenant and project binding, and checks quorum capacity for routine, independent review, elevated changes and release. | Verify real human enrollment and revocation, key custody, policy pinning, time-bound signatures and actual requester identity at the broker. |

Every run reports every stage. Only the selected goal and its prerequisites determine the exit code. The steps checked under `pilot` concern adoption against a team's own approved QA target. The bundled loopback [browser pilot](qa-pilot.md) has separate instructions and synthetic data.

## Configure the project

Make an operator-owned copy of [the project example](../config/project.example.json). Keep it in ignored `config/project.local.json` or a private project settings directory. For a team policy, include a top-level `projectId` matching the protected approval envelope and roster. Set the QA tenant using `execution.environments.qa.tenant`. Provide only metadata required by your project. Keep credentials in the host's designated secret store.

- Use an allowed Spec Kit root, or configure at least one scoped Jira or Azure DevOps server and its permitted projects. Spec-only, tracker-only and combined configurations are supported. Offline imports can use authorized local exports independently of connector configuration.
- Provide the isolated Playwright server, the GitHub adapter and allowed repositories. Set the candidate branch and choose a named release selection included in `execution.selections`. Each live run still requires an owner-approved manifest, candidate SHA and actual expanded catalog.
- Use an exact HTTPS origin without query, credentials, path or fragment. Loopback HTTP is supported for QA. The doctor inspects the allowlist string. The host must enforce that allowlist, including redirects and network egress.
- Keep screenshots and raw run data private and set retention. Set the token budget and maximum diagnostic iterations to positive whole numbers. Use a QA-specific configuration with production effects disabled.

## Choose an approval profile

Use the team size appropriate for the project's separation-of-duties needs. The implementation reads the rules from [the runtime governance module](../src/team-governance.ts). A change to its role requirements affects this assessment.

| Profile | Adoption and approval responsibilities |
| --- | --- |
| `solo` | The original owner receipt authorizes each phase. Technical review still uses a separate reviewer identity. Omit the team roster. |
| `small` | A QA engineer, QA lead or maintainer handles ordinary approvals. Elevated changes and release require an eligible human independent of the requester. |
| `medium` | All phases exclude the requester. Release requires distinct QA-lead and release-manager/maintainer signers. Plan backups for both responsibilities. |
| `corporate` | Routine approval requires an independent QA engineer or lead. Elevated work needs an independent QA lead and operations signer. Release requires an independent QA lead and a release manager. |

The read-only roster check treats every enrolled human as a potential requester. It reports a missing capability if any such requester could leave the remaining eligible humans unable to fill all slots. Each person fills at most one slot, including people with several roles. This is a planning check. The broker evaluates the actual requester, action risk, current policy and signed receipts for every run.

The protected team-policy JSON contains `version`, `profile`, `tenant`, `project`, `rosterVersion` and `humans`. Each enrolled human has an `id`, `kind: "human"`, a distinct Ed25519 `publicKeyPem` and allowed `roles`. Configure it through the project's trusted onboarding process. Keep only public enrollment material in the doctor input.

```sh
node src/onboarding-cli.ts --config config/project.local.json --team solo --goal pilot
node src/onboarding-cli.ts --config config/project.local.json --team small --goal governance --policy /protected/qa/team-policy.json
node src/onboarding-cli.ts --config config/project.local.json --team medium --goal governance --policy /protected/qa/team-policy.json --json
node src/onboarding-cli.ts --config config/project.local.json --team corporate --goal governance --policy /protected/qa/team-policy.json --json
```

Use paths appropriate to the host. Relative paths resolve against the current working directory. Omitting `--config` always loads the tracked synthetic example, even when invoked from another directory. The CLI reads at most one MiB per file and accepts regular local JSON files. It never prints supplied identities, project paths, policy keys, connector values or input parse details.

## Automation and recovery

| Exit | Meaning | Next action |
| --- | --- | --- |
| 0 | Configuration checks for this goal passed, or help was requested. | Review the listed operator verifications and progress through the normal human approval gates. |
| 2 | One or more prerequisites for this goal are missing, mismatched or ineligible. | Inspect the static check IDs, update the private configuration or roster, then rerun. |
| 1 | Invalid command, unreadable/oversized local input, malformed JSON or unsupported project schema. | Check `--help`, local file permissions and `schemaVersion: 1`. |

With `--json`, stdout contains a versioned result with the profile, goal, check IDs, statuses, operator verifications and `missingForGoal`. Input errors write a generic message to stderr and exit 1. A green report is evidence of configuration completeness at the chosen stage. Runtime identity, human consent, authenticated test outcomes and release eligibility require separate verification.
