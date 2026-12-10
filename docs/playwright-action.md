# Add a QA review to an existing Playwright PR check

Keep the team's test command, browsers and Allure reporters. Add Playwright's built-in JSON reporter alongside them in the existing configuration, for example `['json', { outputFile: process.env.QA_JSON }]`. Run the action on GitHub.com after installing the suite's usual Node version (20 or newer). Pin the action to the full reviewed commit SHA.

```yaml
# Inside the existing pull_request test job, after checkout and setup
- name: Run the existing Playwright suite
  id: suite
  env:
    QA_JSON: qa-results/${{ github.run_id }}-${{ github.run_attempt }}-normal.json
  run: npx playwright test
- name: QA recommendation
  if: always()
  uses: rvega9607-star/qa-agentic-sdlc/actions/playwright-review@REVIEWED_COMMIT_SHA
  with:
    report: qa-results/${{ github.run_id }}-${{ github.run_attempt }}-normal.json
    outcome: ${{ steps.suite.outcome }}
    mode: advisory
```

Read the recommendation in the PR's **Checks → job summary**. The workflow also saves a Markdown download. The review needs no PR write permission. Leave the team's existing test exit behavior in place. Advisory publishes findings; enforce fails the action on an `investigate` or `incomplete` decision. Add the enforcing job to required checks when the team is ready.

## Verify that a repair still catches a known defect

Run the same suite a second time in the same checkout and job against a controlled defective version of the application. Give its step an ID such as `defect`, set `continue-on-error: true` on that step to allow its expected failure, and set `QA_JSON` to a distinct run-and-attempt-specific path. Keep the test selection, browser project, inputs and configuration identical. Give the business assertion a distinctive Playwright message. Supply these additional inputs to the same action:

```yaml
    defect-report: qa-results/${{ github.run_id }}-${{ github.run_attempt }}-defect.json
    defect-outcome: ${{ steps.defect.outcome }}
    test-title: reopens an edited draft and displays its new title
    assertion-marker: persisted title after reopening
    mode: enforce
```

The designated title must match one test in the reported selection. For a browser matrix, run each project in its own job. For shards, merge complete results before review or assess each shard separately. A skipped case, retry, missing result, different selection or unrelated failure cannot pass the paired check. Run against the workflow checkout with fresh report paths. The action evaluates the supplied suite and records the workflow SHA. A protected release verifier must independently establish provenance for privileged decisions.
