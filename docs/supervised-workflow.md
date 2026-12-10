# Operating the supervised QA workflow

The public pilot exercises synthetic data on a loopback app. A team deployment connects the same controls to its own signing identities, protected storage and approved adapters.

Choose the solo, small, medium or corporate profile using the [adoption guide](team-adoption.md). Run `npm run onboarding` for a read-only configuration check. To compare costs, defects and time to evidence by team size, see the [team benchmark](team-benchmark.md).

## Start on a clean checkout

Use Node 24.13.1 for parity with CI. From the repository root, run `npm run test:policy` to exercise the approval broker, criterion coverage, manual handoffs, signed evidence, phase routing and learner. Run `npm run eval:demo` for a synthetic scorecard. The demo identifies itself as simulated. The measured evaluation accepts independent trial records.

For a real browser run against the included synthetic app, follow [the QA pilot](qa-pilot.md). For the independent compiler, lint, format and duplicate checks, follow [the code quality guide](code-quality.md). Configure the owner and the project-specific origins, tenant, browser account, command allowlist and release selection before enabling any private connector.

## Phase decisions

| Stage | Owner reviews | Enforced output or stop condition |
| --- | --- | --- |
| Intake and case design | Reviewed version of the story, source locations, criteria by actor, observable outcomes and any residual risk | Validate the signed case plan against the authoritative criterion IDs, 1–6 focused cases and exactly one E2E. Ambiguity returns to the owner. |
| Exploration | Named tenant, build, cases, browser actions, approved fixture IDs and cleanup plan | The manual worker writes a private per-case handoff. Its verified mode records leases, reconciles interrupted operations and verifies absence. |
| Authoring and review | Current manual reference, test patch and documentation | A reviewer with a separate identity signs the candidate, story, diff, documentation and verdict for every criterion. A changed assertion or missing verdict returns to authoring. |
| Local, CI and health | Immutable commit and application digest, catalog selection, environment and command manifests | Register runs before execution, verify workstation and CI signatures separately, and preserve every first outcome. An owner disposition for infrastructure requires fresh evidence. |
| Merge and final verification | Merge result confirmed with the provider, actual SHA of the protected branch, and proposed final runs | The path is merge → final-local → final-ci → final-health → deploy. Each phase has its own owner decision. A superseded SHA or red final run blocks deployment. |
| Observe and learn | Smoke result, open incidents, measured comparison and rollback revision | Record failed and blocked phase outcomes for the learner. A rule proposal goes through independent evaluation and owner approval. |

## Connect a team-owned project

1. Deploy the [approval broker](approval-broker.md) in a host-owned directory. Keep its SQLite database, private fixture journals and raw reports outside Git. Limit writers to the host identity. Use transactional managed storage for hosts that cannot share one reliable local database.
2. Use the [supervised host](supervised-host.md) to provision immutable manifests, public verification keys, role identities, project scope, evidence policies and per-operation adapters. Workers receive a scoped action handle. Keep the owner signing service outside the worker boundary. Credentials for GitHub, the tracker, browser or messaging belong to separately scoped host adapters.
3. Supply the [manual handoff store](manual-handoffs.md) with a tenant-scoped fixture adapter and a redaction policy. Rehearse interrupted setup and cleanup before granting access to team data.
4. Configure [release evidence](release-evidence.md) from a registered workstation and independently controlled CI identity. Fetch the actual merge result and branch head from the trusted provider. Start with the [synthetic rollback rehearsal](rollback-rehearsal.md), then implement deployment and approved rollback using the team's immutable application digest.
5. Run one story in QA and preserve its private evidence. Exercise an interrupted fixture, changed acceptance criterion, failed E2E, rerun, changed merge SHA and proposed learner rule before requesting permission for a higher environment.

The default configuration uses Astra for orchestration and separate maximum-reasoning sessions for coding and review. Resolve these profiles against the configured provider during onboarding. Measure [skill effectiveness](skill-evaluation.md) across all workers before promoting a version or expanding the expert budget.
