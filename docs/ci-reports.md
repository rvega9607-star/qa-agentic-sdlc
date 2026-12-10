# Read a CI run report

Open a run of **QA core verification**, **QA code quality** or **Synthetic browser pilot** in GitHub Actions. Its report job shows the Markdown in the job summary and links to the download. The artifact and the file inside it both use `ci-run-<source-run-id>-attempt-<source-attempt>.md`. GitHub delivers the artifact as a ZIP archive. Each rerun has its own attempt number.

| Report location | Information available |
| --- | --- |
| Source run, **Deliver CI run report** | Upstream job conclusions, times, failed or cancelled steps, and links to their GitHub logs. The source workflow is still running when this snapshot is prepared. The report job and the final required check are excluded. |
| Browser section | Selected cases, discovered cases, Playwright and Allure attempts, Allure HTML generation and fixture cleanup. The job exports only the small enumerated result set for its own GitHub run and attempt. Raw Allure files and logs stay with the runner. |
| Intentional failure rehearsal | A separate section verifies the one expected failed assertion, its first attempt in both reporters, the expected test exit code and cleanup. The primary suite still needs its own clean evidence. |
| Recovery run, **Recover missing Markdown report** | The completed source run’s metadata and available job steps. The original event supplies the source run ID, attempt and conclusion. Browser evidence is marked unavailable. |

The normal report takes its upstream conclusion from the caller’s completed dependencies and retrieves the job inventory from GitHub’s attempt-specific endpoint. A failed check, cancellation or missing evidence stays visible. If GitHub cannot return all job pages, the report marks its inventory incomplete and retains the pages already received. The artifact is uploaded before the normal report job checks the verdict. For large reports the summary links to the full download.

On a partial rerun, GitHub can reuse a dependency from the previous attempt. The reporter checks the run ID and attempt stamped on each browser output. Use **Re-run all jobs** when the current attempt needs fresh results from both the browser suite and its rehearsal.

## Find a report after early cancellation

If the source workflow stopped before its report job uploaded the file, open **Actions → Recover QA run report** and find **Report recovery for run … attempt …** matching the source. Recovery first searches for the exact, unexpired artifact on the original run. If it finds one, its job summary links directly to that artifact. Otherwise the recovery run publishes the Markdown under the original run and attempt name. Its summary links to the recovered download.

GitHub starts recovery when it emits a matching completed event and the recovery workflow exists on the default branch. A run that GitHub never creates, an undelivered completion event, a failed recovery runner or an unavailable artifact service can prevent delivery. If the recovery run itself failed, rerun that recovery job after service returns. The recovery code uses the protected default-branch workflow revision, reads metadata with read-only permissions and never downloads source artifacts. Repository artifact retention controls apply to downloads.

## GitHub-managed CodeQL runs

Default setup runs in GitHub’s managed **CodeQL** workflow. The observer subscribes to that workflow’s completion and recognizes the exact provider path `dynamic/github-code-scanning/codeql`, event `dynamic` and originating repository. Run titles can vary with the trigger, including `PR #10` and `Push on main`. The downloadable report lists the scan jobs, step conclusions and links. The repository’s **Security → Code scanning** view holds the findings. The report preparation log records the generated filename and verdict.

If a completed scan has no matching report, open **Actions → Recover QA run report → Run workflow**, select the default branch and enter the **original CodeQL run ID and attempt**. The reporting job retrieves that exact attempt and verifies its managed identity before generating the Markdown. The upload and summary appear on the reporting run. Re-run this reporting job if GitHub temporarily cannot provide the source attempt for verification. Recovery runs are excluded from the completion subscription.

The repository’s [managed workflow metadata](https://api.github.com/repos/rvega9607-star/qa-agentic-sdlc/actions/workflows/448042474) and [sample completed scan](https://github.com/rvega9607-star/qa-agentic-sdlc/actions/runs/48495173630) show the source identity used by this check.

[GitHub’s job and step metadata API](https://docs.github.com/en/rest/actions/workflow-jobs#list-jobs-for-a-workflow-run-attempt) · [Artifact metadata API](https://docs.github.com/en/rest/actions/artifacts#list-workflow-run-artifacts) · [Workflow completion events](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_run)
