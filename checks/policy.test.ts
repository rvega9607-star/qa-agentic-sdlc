import { design } from './case-design-fixture.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { approvalBytes, checkDecision, digest, releaseEligible, validatePlan } from '../src/policy.ts';
import type { ChangeEnvelope, Evidence, StoryPlan } from '../src/policy.ts';

const plan: StoryPlan = {
  requested: 1,
  criteria: ['AC1'],
  cases: [
    {
      design,
      automationScore: 100,
      id: 'C1',
      kind: 'functional',
      criteria: ['AC1'],
      intentKey: 'valid-title',
      expected: 'Saved',
    },
    {
      design,
      automationScore: 100,
      id: 'E1',
      kind: 'e2e',
      criteria: ['AC1'],
      intentKey: 'resume-after-reload',
      expected: 'Present after reload',
    },
  ],
};
test('accepts a traced one-case plan with its E2E', () => validatePlan(plan));
test('rejects seven focused cases, missing E2E and uncovered criteria', () => {
  assert.throws(() => validatePlan({ ...plan, requested: 7 }));
  assert.throws(() => validatePlan({ ...plan, cases: plan.cases.slice(0, 1) }));
  assert.throws(() => validatePlan({ ...plan, criteria: ['AC1', 'AC2'] }));
});
test('rejects duplicated intentions and unrecognized criteria', () => {
  const cases = structuredClone(plan.cases);
  const second = cases[1];
  assert.ok(second);
  second.intentKey = ' VALID-TITLE ';
  assert.throws(() => validatePlan({ ...plan, cases }));
  second.intentKey = 'reload';
  second.criteria = ['unmapped'];
  assert.throws(() => validatePlan({ ...plan, cases }));
});
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const scope: ChangeEnvelope = {
  project: 'demo',
  storyRevision: 'QA-10/2',
  phase: 'explore',
  artifactSha256: digest('draft'),
  candidateSha: 'c'.repeat(40),
  previousReceipt: digest('cases'),
  scopeSha256: digest('steps'),
  ownerId: 'owner-demo',
  expiresAt: '2030-01-01T00:00:00Z',
  nonce: 'unique-test-nonce-1234',
};
const signature = sign(null, approvalBytes(scope), privateKey);
const today = new Date('2026-12-10T00:00:00Z');
test('validates an exact decision and rejects phase, SHA, owner or scope changes', () => {
  assert.equal(checkDecision(scope, signature, publicKey, today), digest(approvalBytes(scope)));
  for (const change of [
    { phase: 'deploy' as const },
    { candidateSha: 'd'.repeat(40) },
    { scopeSha256: digest('changed') },
    { ownerId: 'bot' },
    { artifactSha256: digest('edited') },
  ]) {
    assert.throws(() => checkDecision({ ...scope, ...change }, signature, publicKey, today));
  }
});
test('rejects a valid decision signed with a key other than the trusted owner key', () => {
  assert.throws(
    () => checkDecision(scope, signature, generateKeyPairSync('ed25519').publicKey, today),
    /Owner signature/,
    'owner signature must reject a different key',
  );
});
test('rejects expiry and orphaned non-initial approvals', () => {
  assert.throws(() => checkDecision(scope, signature, publicKey, new Date(scope.expiresAt)));
  const orphan = { ...scope, previousReceipt: 'GENESIS' };
  assert.throws(() => checkDecision(orphan, sign(null, approvalBytes(orphan), privateKey), publicKey, today));
});
const required = ['C1', 'E1'];
const target = {
  repo: 'demo/project',
  sha: 'c'.repeat(40),
  buildDigest: digest('app build'),
  environment: 'qa',
  selectionHash: digest(JSON.stringify(required)),
  configHash: digest('configuration'),
  toolchainHash: digest('tools'),
};
function run(lane: 'local' | 'ci'): Evidence {
  return {
    lane,
    target: { ...target },
    complete: true,
    qualityPassed: true,
    cleanupPassed: true,
    reportPassed: true,
    results: required.map((id) => ({ id, status: 'passed', attempts: 1 })),
  };
}
test('matches independently obtained local and CI results for every selected ID', () => {
  assert.equal(releaseEligible(target, required, run('local'), run('ci')), true);
  assert.equal(releaseEligible(target, required, run('ci'), run('ci')), false);
  assert.equal(releaseEligible(target, [], run('local'), run('ci')), false);
});
test('rejects stale SHA, build drift, partial selection and missing data', () => {
  const ci = run('ci');
  assert.equal(releaseEligible(target, ['C1'], run('local'), ci), false);
  for (const change of [{ sha: 'd'.repeat(40) }, { buildDigest: digest('other') }, { environment: 'staging' }]) {
    assert.equal(releaseEligible(target, required, run('local'), { ...ci, target: { ...target, ...change } }), false);
  }
  ci.results.pop();
  assert.equal(releaseEligible(target, required, run('local'), ci), false);
});
test('rejects retries, skips, duplicates, report failure and cleanup failure', () => {
  for (const status of ['failed', 'flaky', 'skipped'] as const) {
    const ci = run('ci');
    const first = ci.results[0];
    assert.ok(first);
    first.status = status;
    assert.equal(releaseEligible(target, required, run('local'), ci), false);
  }
  for (const key of ['complete', 'qualityPassed', 'cleanupPassed', 'reportPassed'] as const) {
    const local = run('local');
    local[key] = false;
    assert.equal(releaseEligible(target, required, local, run('ci')), false);
  }
  const ci = run('ci');
  const [first, second] = ci.results;
  assert.ok(first && second);
  first.attempts++;
  assert.equal(releaseEligible(target, required, run('local'), ci), false);
  ci.results[0] = second;
  assert.equal(releaseEligible(target, required, run('local'), ci), false);
});
