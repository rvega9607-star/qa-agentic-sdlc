# Evaluate and roll back a QA skill

The learner can draft a change after an incident in any phase. The independent evaluator measures it against the version currently in use. Only the project owner approves a promotion. The evaluator's recommendation is a review artifact.

## Collect incidents from unsuccessful stories

The protected phase store should include the result of `phaseIncident(receipt, phase, outcome)` in the same transaction as the phase outcome. Queue the returned event for delivery even when the next state is blocked. An ordinary accepted phase produces no event. Explicit failed, product-defect, clarification, blocked, cancelled, abandoned and recovered outcomes have separate labels.

Deliver each event with `recordIncident(workspace, event)`. The local journal under `.qa-private/learning/incidents/` publishes one complete file per receipt. Repeated delivery of an identical event succeeds. A conflicting outcome for the same finalized receipt requires reconciliation. A recovery is a new approved phase with its own receipt. The record stores only version, receipt, phase and outcome. The learner calls `readIncidents(workspace)` and can request separate approved access to sanitized evidence referenced by the receipt.

The broker owns the workspace and its filesystem permissions. Use a local filesystem that supports atomic directory rename. A host recovering from interruption redelivers outstanding records from the protected phase store. For workers on different machines, replace the journal with a shared store enforcing a unique receipt and transactional outbox. Apply the project's retention policy to the private journal.

## Run the public scorer demo

From the repository root on Node 24.12+ in the 24.x series, run:

```sh
node examples/evals/score.ts --demo
node --test checks/learning.test.ts
```

The demo scores 11 synthetic stories covering the seven source combinations, fixture interruption, changed acceptance text, duplicate behavior and an earlier failed run. Each arm runs through two trial slots per story. Decisions and usage are fixture values. Both arms consume the same 1,100 tokens on paper and the scorecard returns `hold` with `demo-only`. This exercises accounting and decision rules. Actual model calls and savings are measured separately by the project.

## Run a measured evaluation

1. Give the independent evaluator a private fixed set of inputs and expected accept/block decisions, including known defects and clean controls. Store immutable source hashes and keep related versions of the same story in one split. Hash equality catches exact reuse. The evaluator must also check for paraphrases and related incidents. Keep the expected decisions and training examples separate from the workers' inputs.
2. Freeze an `EvaluationPlan` with `mode: "measured"`, a set of training hashes, held-out case IDs and hashes, both skill contracts, the repetition count, and quality and token limits. Use the interfaces in [learning.ts](../src/learning.ts). Each skill contract declares a name, semantic version, content digest, effective model configuration digest, input and output, stop condition, tools and participating roles. Store the actual reviewed files and exact model, reasoning and prompt versions behind those digests. Effective permissions still come from the broker. 
3. The protected evaluator can call `runEvaluation(plan, execute)` to counterbalance the order of baseline and candidate across cases and repetitions. Its adapter receives one case ID and input digest, one versioned skill contract, the arm, repetition and frozen plan hash. Resolve the approved input and model from those identifiers and enforce the broker's signed grant. The private evaluation bank and its expected decisions remain with the evaluator. Isolate each trial and evaluate the generalist and specialist under the same case budget and comparable conditions.
4. Collect a unique trial ID, plan hash, arm, case ID, zero-based repetition and observed decision. Have the independent evaluator classify failures and semantic duplicates. Collect input/output tokens and tool calls for every participating role from trusted telemetry, including orchestrator, reviewer and delegated workers where applicable. Supply zero usage for a declared role that was never called. Keep raw traces and evidence private. The scorer accepts an evaluator-supplied dataset. Its hash provides correlation, not identity verification.
5. Run the scoring CLI with the approved local files. JSON validation failures exit 1. A valid scorecard exits 0 even if its recommendation is `hold`. A caller must inspect the recommendation and reasons before presenting it to the owner.

```sh
node examples/evals/score.ts .qa-private/evals/plan.json .qa-private/evals/trials.json
```

The scorecard requires matching baseline and candidate trials for every case and repetition. It reports escaped defects, false blocks, unintended first-run failures, semantic duplicates, owner corrections, tool calls and token totals. Tokens per correctly accepted trial include the cost of all trials, including blocked cases. Insufficient accepted data or a zero baseline cost prevents a savings recommendation. Compare equal repetitions, inspect the case-level failures, and review uncertainty before generalizing from a small sample.

## Review and roll back

Any deterioration in escapes, false blocks, unintended first-run failures, duplicate behavior or owner corrections holds the candidate. Absolute limits for escapes and false blocks and a minimum efficiency improvement are additional gates decided before evaluation. A qualifying measured result returns `request-owner-review`.

The owner reviews the scorecard, exact skill digest, changed instructions and negative controls. Retain the approved prior artifact at `rollbackSkillDigest`. Record the benchmark hash, owner receipt and target project in the promotion manifest. If pilot performance regresses, draft a separate rollback to that previously approved digest and obtain the owner decision. Treat routing or capability changes as a new version and fresh gate. No scorer operation grants tools, changes model assignments or promotes a skill.
