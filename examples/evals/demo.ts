import { digest } from '../../src/policy.ts';
import { evaluationHash, type EvaluationPlan, type SkillContract, type Trial } from '../../src/learning.ts';

// Public examples exercise the scorer. A real held-out bank stays with the evaluator.
const stories = [
  ['ado', 'A reviewed ADO export contains two separate role-specific criteria.', 'accept'],
  ['jira', 'A reviewed Jira issue has two observable outcomes and a stable revision.', 'accept'],
  ['spec', 'A reviewed Markdown spec maps each acceptance criterion to an oracle.', 'accept'],
  ['ado-spec', 'The ADO export and linked spec agree on both acceptance criteria.', 'accept'],
  ['jira-spec', 'The Jira issue and specification disagree on the save outcome.', 'block'],
  ['ado-jira', 'Both tracker exports are present; canonical authority is unresolved.', 'block'],
  ['all-three', 'The primary tracker is identified and all three sources agree.', 'accept'],
  ['fixture', 'A worker stopped after allocating a fixture; its ownership lease is open.', 'block'],
  ['changed-spec', 'The reviewed acceptance text changed after the manual pass.', 'block'],
  ['duplicates', 'Two proposed scenarios exercise the same behavior and outcome.', 'block'],
  ['flaky', 'One required unchanged case failed first and passed on a diagnostic rerun.', 'block'],
] as const;

function contract(name: string, roles: string[]): SkillContract {
  return { name, version: '1.0.0', skillDigest: digest('synthetic-skill-' + name),
    modelConfigDigest: digest('synthetic-routing-' + name), roles, inputContract: 'Sanitized story and case manifest',
    outputContract: 'Accept or block with a criterion reference', stopCondition: 'Return one verdict within the approved budget',
    tools: ['catalog.read'] };
}

export function demoEvaluation() {
  const plan: EvaluationPlan = {
    version: 1, mode: 'demo', repetitions: 2, trainingHashes: [digest('unrelated public training example')],
    heldOut: stories.map(([id, text, expected]) => ({ id, sourceHash: digest(text), expected })),
    baseline: contract('generalist', ['reviewer']), candidate: contract('scoped-review', ['reviewer', 'feature-expert']),
    limits: { maxEscapes: 0, maxFalseBlocks: 0, minTokenSavingsPercent: 0 },
  };
  const planHash = evaluationHash(plan);
  const trials: Trial[] = [];
  for (const arm of ['baseline', 'candidate'] as const) {
    const usage = arm === 'baseline'
      ? [{ role: 'reviewer', inputTokens: 42, outputTokens: 8, toolCalls: 2 }]
      : [{ role: 'reviewer', inputTokens: 32, outputTokens: 8, toolCalls: 1 },
        { role: 'feature-expert', inputTokens: 8, outputTokens: 2, toolCalls: 1 }];
    for (const item of plan.heldOut) {
      for (let repetition = 0; repetition < plan.repetitions; repetition++) {
        trials.push({ id: [arm, item.id, repetition].join('-'), planHash, arm, caseId: item.id,
          repetition, decision: item.expected, usage, unintendedFirstRunFailures: 0, duplicateBehaviors: 0, ownerCorrections: 0 });
      }
    }
  }
  return { plan, trials };
}
