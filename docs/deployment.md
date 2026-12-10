# Install, deploy and operate the QA tools

## Choose what you are deploying

| Component | Runnable entry point | External dependencies |
| --- | --- | --- |
| Offline source intake | `npm run intake -- ...` | Node.js and local story exports. Writes private drafts. |
| Policy and contract checks | `npm run test:policy` | Node.js. Uses synthetic data. |
| Repository CI | GitHub Actions workflow **QA core verification** | GitHub-hosted runner. Read-only permissions and pinned actions; no project credentials. |
| Synthetic browser pilot | [Playwright and Allure pilot](qa-pilot.md) | Locked Node dependencies, Chromium and Java. The app binds to loopback and uses synthetic fixtures. |
| Supervised QA runtime | [Supervised host](supervised-host.md) | Local transactional broker, release-evidence store and fixture journal. Team deployments provide protected host storage, identities, tenant-scoped adapters and an isolated worker runtime. |
| Application deployment | The target project's release adapter | Signed owner decision, tested application digest, independent local/CI evidence and an approved rollback. |

The first two components are command-line programs. Deploying them to a workstation or unattended runner requires a Node installation and a pinned checkout. They do not need a server process, port, database, model subscription or credentials. The configuration example describes settings for a team-owned supervised host; the local CLI reads its command-line arguments.

## Install a reviewed revision

1. Obtain Git and Node.js 24.12 or later in the 24.x series. Record `git --version`, `node --version` and `npm --version` in the deployment log. The observed local baseline was Node 24.13.1. Version 24 runs the repository's erasable TypeScript directly.
2. Select a reviewed commit containing `src/intake-cli.ts`. Before its PR is merged, checkout that PR's reviewed head SHA for an isolated pilot. After merge, select the approved SHA on main. Keep the previous deployed SHA for rollback.
3. Clone the public repository and check out the selected revision. Replace `APPROVED_SHA` below with the actual commit ID. On an existing deployment use a new version directory to avoid disturbing running jobs.

```sh
git clone https://github.com/rvega9607-star/qa-agentic-sdlc.git qa-sdlc-release
cd qa-sdlc-release
git fetch origin
git checkout --detach APPROVED_SHA
git rev-parse HEAD
node --version
npm run test:policy
npm run intake -- --help
```

The offline CLI and checks use Node built-ins. Skip package installation for these entry points. A checkout lacking the intake script predates the feature. A checkout with extra unreviewed files should not become the runner's release directory.

## Verify the installation end to end

Use a synthetic Jira issue and spec. Separate the output workspace from the release checkout so it survives version changes.

**PowerShell**

```powershell
$qaWorkspace = Join-Path ([System.IO.Path]::GetTempPath()) 'qa-sdlc-smoke'
npm.cmd run intake -- --jira examples/intake/jira.json --spec examples/intake/spec.md --workspace "$qaWorkspace"
if ($LASTEXITCODE -ne 0) { throw 'Intake smoke check failed' }
Get-ChildItem -LiteralPath (Join-Path $qaWorkspace '.qa-private/intake') -Filter '*.json'
```

**Linux or macOS shell**

```sh
qa_workspace="$(mktemp -d)"
npm run intake -- --jira examples/intake/jira.json --spec examples/intake/spec.md --workspace "$qa_workspace"
ls -l "$qa_workspace/.qa-private/intake"
```

Expect two source references, two criterion IDs, no blocking questions and one JSON draft for that fingerprint. Repeat the command with the same files and workspace. The result should reference the same fingerprint. For a negative smoke test, supply both ticket files without `--primary`; expect exit 2 and a draft asking for the authoritative source. Use the [source matrix](source-intake.md) for the exact operating commands.

## Deploy the CLI to a team runner

Use a versioned, read-only code directory and a separate data directory owned by the runner account. Apply host filesystem permissions or Windows ACLs for that account; ignore rules only govern Git. Set the job's working directory to the selected checkout so npm can find package.json. Pass absolute paths for inputs and `--workspace` for durable outputs. Preinstall the supported Node version in the runner image. The CLI can run without network access after installation.

For each job, record tool SHA, Node version, project alias, input references, output fingerprint, exit code and the owner decision reference. Keep file contents, raw reports, screenshots and keys private. Treat exit 2 as a review queue item and exit 1 as a job error. A zero exit still requires human acceptance before case design.

To update, install the new revision beside the old one. Run policy tests and a synthetic positive and negative smoke test. Switch the launcher's checkout or working directory only after owner approval. If the candidate fails, point it back to the previously verified checkout. Preserve the separate private data workspace. Recreate drafts on a new version and review any changed fingerprints before reuse. For the application under test, track a separate application digest and rollback plan.

## GitHub Actions and pull requests

Changes to main go through a PR. The **QA core verification** workflow executes the repository's offline checks on PRs to main, on the resulting main commit and on manual dispatch. Look for the **QA core policy tests** job in the PR checks, its head SHA and its conclusion. Bring the PR branch up to date before merging. The default branch rules also require conversation resolution and CodeQL results. See the [verified branch rules](https://github.com/rvega9607-star/qa-agentic-sdlc/settings/rules/29172232).

For a manual core check, open **Actions**, select **QA core verification**, use **Run workflow**, select a branch and inspect the resulting job. This repository check does not exercise a connected application. The [supervised run template](../reference/workflows/qa.yml.proposed) defines application branch, SHA, case selection, environment and receipt. It requires a trusted reusable workflow before activation. Keep the privileged broker separate from jobs running the candidate's code.

## Commission a live pilot

| Stage | Build or configure | Evidence required before the next stage |
| --- | --- | --- |
| Owner identity and receipts | Verify human identity outside workers; implement claim, finish and reconcile in durable storage; pin the owner public key and support revocation. | Duplicate concurrent claims produce one effect. Restart between claim and finish reconciles cleanly. |
| Intake adapter | Select a source profile, read only approved projects and fields, discover the provider's tool schemas and preserve the source revision. | Compare scrubbed live samples to the offline fixture shapes and resolve differences. |
| Manual exploration | Approve test origin, account, build, data ownership and steps. Isolate the browser profile and restrict network egress outside it. | Obtain observed outcomes and verify per-case cleanup. The manual-memory implementation is tracked in [PR #1](https://github.com/rvega9607-star/qa-agentic-sdlc/pull/1). |
| Automation and review | Replace illustrative POM labels and fixture endpoints with observed contracts. Lock the Playwright, browser, Allure and quality toolchain. | Independent review plus a deliberately failing test that produces a useful report and still cleans up. |
| Release controls | Verify local workstation identity and GitHub run provenance; compare required cases, app digest, config, toolchain and SHA. | A stale SHA, skipped test, retry, missing report or orphaned data blocks promotion. Demonstrate rollback in a test environment. |

A production runtime, hosted model workers and cross-machine private evidence storage require implementation and acceptance beyond deploying the offline CLI. Track those dependencies in the [readiness audit](readiness-audit.md). Reference material: [Node's TypeScript support](https://nodejs.org/docs/latest-v24.x/api/typescript.html) and [manual GitHub Actions runs](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow).
