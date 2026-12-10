import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { digest } from '../src/policy.ts';
import {
  evaluationHash,
  phaseIncident,
  readIncidents,
  recordIncident,
  runEvaluation,
  scoreEvaluation,
} from '../src/learning.ts';
import { demoEvaluation } from '../examples/evals/demo.ts';

test('blocked and failed phase receipts reach the private learner exactly once on redelivery', async (t) => {
  const workspace = await mkdtemp(join(tmpdir(), 'qa-learning-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  assert.deepEqual(await readIncidents(workspace), []);
  const events = ['needs-clarification', 'product-defect', 'failed', 'cancelled', 'abandoned', 'recovered'].map(
    (outcome) => phaseIncident(digest(outcome), 'explore', outcome)!,
  );
  for (const event of events) {
    assert.ok(Object.isFrozen(event));
    const extended = { ...event, rawStory: 'private-marker' };
    await Promise.all([recordIncident(workspace, extended), recordIncident(workspace, event)]);
  }
  const dir = join(workspace, '.qa-private', 'learning', 'incidents');
  const names = await readdir(dir);
  assert.equal(names.length, 6);
  for (const name of names)
    assert.doesNotMatch(await readFile(join(dir, name, 'event.json'), 'utf8'), /private-marker/);
  assert.deepEqual((await readIncidents(workspace)).map((e) => e.outcome).sort(), events.map((e) => e.outcome).sort());
  await assert.rejects(recordIncident(workspace, { ...events[0]!, outcome: 'cancelled' }), /Conflicting/);
  assert.deepEqual(
    (await readIncidents(workspace)).find((e) => e.receipt === events[0]!.receipt),
    events[0],
  );
  assert.equal(phaseIncident(digest('clean'), 'ci', 'accepted'), undefined);
  assert.throws(() => phaseIncident(digest('x'), 'ci', 'arbitrary free text'), /Unknown/);
});

test('demo scores both matched arms, all roles and negative controls without recommending promotion', () => {
  const { plan, trials } = demoEvaluation();
  const a = scoreEvaluation(plan, trials);
  assert.deepEqual(scoreEvaluation(plan, [...trials].reverse()), a);
  assert.equal(a.candidate.trials, plan.repetitions * plan.heldOut.length);
  assert.equal(a.candidate.totalTokens, a.baseline.totalTokens);
  assert.equal(a.candidate.totalTokens, a.candidate.trials * 50);
  assert.equal(a.savingsPercent, 0);
  assert.deepEqual(a.reasons, ['demo-only']);
  assert.equal(a.rollbackSkillDigest, plan.baseline.skillDigest);
  assert.equal(a.recommendation, 'hold');
});

test('measured candidates require owner review and hold on weaker quality or missing efficiency', () => {
  const { plan, trials } = demoEvaluation();
  plan.mode = 'measured';
  plan.limits.minTokenSavingsPercent = 5;
  const hash = evaluationHash(plan);
  for (const trial of trials) {
    trial.planHash = hash;
    if (trial.arm === 'candidate')
      trial.usage = trial.usage.map((usage) => ({ ...usage, inputTokens: usage.inputTokens - 2 }));
  }
  assert.equal(scoreEvaluation(plan, trials).recommendation, 'request-owner-review');
  const escaped = trials.find((t) => t.arm === 'candidate' && t.decision === 'block')!;
  escaped.decision = 'accept';
  const falseBlock = trials.find((t) => t.arm === 'candidate' && t.caseId === 'ado')!;
  falseBlock.decision = 'block';
  falseBlock.duplicateBehaviors++;
  falseBlock.unintendedFirstRunFailures++;
  const scored = scoreEvaluation(plan, trials);
  assert.equal(scored.recommendation, 'hold');
  for (const reason of [
    'escaped-defects',
    'false-blocks',
    'duplicateBehaviors',
    'unintendedFirstRunFailures',
    'token-budget',
  ]) {
    assert.ok(scored.reasons.includes(reason));
  }
});

test('rejects missing arms, reused trial slots, missing token attribution and training leakage', () => {
  const { plan, trials } = demoEvaluation();
  assert.throws(() => scoreEvaluation(plan, trials.slice(1)), /Incomplete/);
  assert.throws(() => scoreEvaluation(plan, [...trials, { ...trials[0]!, id: 'another' }]), /Repeated trial slot/);
  assert.throws(() => scoreEvaluation(plan, [{ ...trials[0]!, usage: [] }, ...trials.slice(1)]), /every declared role/);
  assert.throws(
    () => scoreEvaluation(plan, [{ ...trials[0]!, planHash: digest('other') }, ...trials.slice(1)]),
    /Unexpected/,
  );
  plan.trainingHashes.push(plan.heldOut[0]!.sourceHash);
  assert.throws(() => evaluationHash(plan), /disjoint/);
});

test('paired runner counterbalances ordering and hands an adapter a single blinded input', async () => {
  const { plan, trials } = demoEvaluation();
  const order: string[] = [];
  const result = await runEvaluation(plan, async (task) => {
    assert.equal('expected' in task, false);
    assert.equal('heldOut' in task, false);
    assert.deepEqual(Object.keys(task).sort(), ['arm', 'caseId', 'planHash', 'repetition', 'skill', 'sourceHash']);
    order.push(task.arm);
    task.skill.roles.length = 0;
    const observation = trials.find(
      (t) => t.arm === task.arm && t.caseId === task.caseId && t.repetition === task.repetition,
    )!;
    return observation;
  });
  assert.deepEqual(order.slice(0, 4), ['baseline', 'candidate', 'candidate', 'baseline']);
  assert.ok(plan.baseline.roles.length > 0);
  assert.deepEqual(result.scorecard, scoreEvaluation(plan, trials));
});
