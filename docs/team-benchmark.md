# Compare a QA pilot across team sizes

Use this scorecard to decide whether a workflow deserves a wider pilot within a small, medium or corporate team cohort. The three machine-readable labels are `small`, `medium` and `enterprise` (corporate). The baseline is the team's existing workflow. The candidate is the proposed agent workflow. The pilot sponsor records cohort membership and size definitions before collection. Each cohort has its own measurements, sample sufficiency and decision. A small team's shorter setup time cannot offset a medium team's slower onboarding.

## Try the synthetic recording template

```sh
node examples/team-benchmark/score.ts --demo
node --test checks/team-benchmark.test.ts
```

The [template](../examples/team-benchmark/pilot-template.json) contains two fictional story pairs for each of the three cohorts. Its small team's onboarding falls from 30 to 20 minutes while the medium team's rises from 40 to 75 minutes. The output retains both results and flags the medium team's tradeoff. `demonstration-only` identifies these numbers. The scorer always sets `marketRankingEligible` to false, including for genuine private pilot measurements. Determining a market rank would require independently sourced, representative comparative evidence.

## Record a private pilot

1. Copy the template into an approved private workspace such as `.qa-private/benchmarks/pilot.json`. Use opaque team IDs and source/selection hashes. Store tickets, time sheets, provider billing and report details separately under project controls.
2. Freeze the workflow revisions, cost model, sample floors, segment definitions and measurement window before enrollment. The example floors of three teams and ten story pairs must be met independently by each cohort. Choose floors appropriate to the decision and supplement them with uncertainty estimates before expanding. Assign each participating team to one cohort. For a legacy `smb` label, use the original enrollment evidence to classify each team and all its story runs as `small` or `medium`. Keep ambiguously classified teams out of the comparison until their sponsor resolves the label. Record onboarding minutes once per team per arm, from the same start condition to the same first usable setup.
3. For each enrolled team and story, record exactly one baseline and one candidate run. The scorer checks segment, story hash, exact application commit, selected case catalog hash, focused case budget, one E2E and independent expected disposition. Give both arms the same build, data, browser targets and acceptance conditions. Reserve separate equal-sized test data namespaces. Lock the independent qualified evaluator's accept/block decision before revealing either arm's verdict. Include known-bad stories and clean controls. A missing or duplicate pair invalidates the input. Group retries into the same story observation.
4. Populate the fields below from actual operator and CI evidence. Declare every participating role in the appropriate roster. Report its cost even if it did zero work. The evaluator should reconcile roster totals against the full billing and time records. Change `source` to `measured` only for verified private data. This label records operator provenance and does not authenticate inputs.

| Fields | How to measure |
| --- | --- |
| `oracle`, `decision` | Expected versus observed story disposition. A false approval is a defective story accepted. A false block is an acceptable story blocked. Each rate uses its corresponding oracle population. |
| `focusedCases`, `e2eCases`, `firstPassCases`, `recoveredFlakes` | Record one to six focused cases and one E2E. Count first-attempt passes against all planned slots, including missing executions. Count a flake when a failed first attempt later passed on the same candidate and conditions and an evaluator confirmed instability. Keep legitimate product failures distinct. |
| `allocatedFixtures`, `verifiedCleanups` | Count records issued and subsequently proven absent in the owned namespace. Unverified allocations remain outstanding. Include one comparable seeded story in each segment to demonstrate cleanup. |
| `roleCostUsdMicros`, `sharedCostUsdMicros` | Record measured costs in integer millionths of USD. Include all roles, including orchestration, specialists, review, rework and human QA work at the declared rate. Include shared compute and tool costs once. Sum costs for every story, including failures, and divide by the number of correctly accepted stories. |
| `reviewerReworkMinutes`, `timeToEvidenceMinutes` | Capture repeated reviewer work after the initial submission, and elapsed time from assignment to a complete reviewable evidence record or terminal failure record. Include blocked stories and use the same clock contract for both arms. |

```sh
node examples/team-benchmark/score.ts .qa-private/benchmarks/pilot.json
```

The command prints aggregate JSON to stdout. An invalid file exits 1. A valid scorecard exits 0 even when the recommendation is to hold. The scorer reports participating teams, matched stories, raw denominators and per-segment averages. Ratios with zero denominators are `null`. Teams without paired work do not enter onboarding averages. No provider calls or external publication occur.

## Interpret the decision

Use `node examples/team-benchmark/score.ts --markdown --demo` to render the fictional pilot, or replace `--demo` with the private input path. The Markdown compares defective stories accepted, correct stories blocked and human review minutes for each arm and cohort. The fractions show the actual denominators; 0/0 means no eligible observations.

Record `reviewMinutes` as the sum of active reviewer person-minutes from first review through the decision, including rework. Two reviewers working for ten minutes count as twenty. Exclude queue time. Legacy inputs without this field still produce the other metrics. An arm with any missing review time shows **unavailable** for this measure and a measured cohort needs more evidence. A rise in review effort is reported as a tradeoff.

Read `sample`, `quality` and `tradeoffs` together. A false approval, additional false blocks, first-attempt regression or any candidate cleanup left unverified produces `hold-for-quality` on measured data. Lower costs do not override these findings. Missing sample floors, labeled controls, paired cleanup or attributable costs produce `collect-more-evidence`. Higher cost per accepted story, slower time to evidence, additional review work or longer onboarding produces `review-cost-or-time-tradeoffs`. Remaining measured results produce `ready-for-pilot-review`. The project owner decides whether to continue and documents outliers, uncertainty, team selection and rollback conditions.

Use [skill evaluation](skill-evaluation.md) to evaluate individual prompt or skill changes on held-out stories. This team benchmark addresses the costs and outcomes of adopting a complete workflow.
