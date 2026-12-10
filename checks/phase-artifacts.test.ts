import { design } from './case-design-fixture.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import {
  approvalBytes,
  digest,
  type ChangeEnvelope,
  type Evidence,
  type Phase,
  type StoryPlan,
} from '../src/policy.ts';
import { dispatchApproved, type ReceiptStore, type PhaseOutcome } from '../src/orchestrator.ts';
import { reviewBytes, reviewRequestHash, type ReviewArtifact, type ReviewVerdict } from '../src/phase-artifacts.ts';

const owner = generateKeyPairSync('ed25519');
const reviewer = generateKeyPairSync('ed25519');
const coder = generateKeyPairSync('ed25519');
const reviewedSha = 'a'.repeat(40);
const mergedSha = 'b'.repeat(40);
const receipt = digest('previous phase');
function decision(phase: Phase, artifact = digest('artifact'), sha = reviewedSha): ChangeEnvelope {
  return {
    phase,
    project: 'sample',
    storyRevision: '42@7',
    candidateSha: sha,
    artifactSha256: artifact,
    scopeSha256: digest('scope'),
    ownerId: 'owner',
    expiresAt: '2030-12-01T15:00:00Z',
    nonce: 'independent-fixture-nonce',
    previousReceipt: receipt,
  };
}
const host: ReceiptStore = {
  async claim() {
    return 'claimed';
  },
  async finish() {},
  async reconcile() {},
};
function dispatch(e: ChangeEnvelope, additions: Partial<ReceiptStore>, outcome: PhaseOutcome = 'accepted') {
  return dispatchApproved(
    e,
    sign(null, approvalBytes(e), owner.privateKey),
    owner.publicKey,
    { ...host, ...additions },
    {
      async applyExact() {
        return outcome;
      },
    },
    new Date('2026-12-10'),
  );
}
test('case acceptance is tied to the signed plan, exact source criteria and case cap', async () => {
  const plan: StoryPlan = {
    requested: 1,
    criteria: ['AC-1'],
    cases: [
      {
        design,
        automationScore: 100,
        id: 'C1',
        kind: 'functional',
        criteria: ['AC-1'],
        intentKey: 'validate',
        expected: 'Valid',
      },
      {
        design,
        automationScore: 100,
        id: 'E1',
        kind: 'e2e',
        criteria: ['AC-1'],
        intentKey: 'persist',
        expected: 'Saved',
      },
    ],
  };
  const e = decision('cases', digest(JSON.stringify(plan)));
  const inputs = { plan, sourceCriteria: ['AC-1'] };
  assert.equal(
    (
      await dispatch(e, {
        async caseArtifact() {
          return inputs;
        },
      })
    ).next,
    'explore',
  );
  await assert.rejects(dispatch(e, {}), /case plan/);
  await assert.rejects(
    dispatch(e, {
      async caseArtifact() {
        return { ...inputs, sourceCriteria: ['AC-1', 'AC-2'] };
      },
    }),
    /case plan/,
  );
  await assert.rejects(
    dispatch(e, {
      async caseArtifact() {
        return { ...inputs, plan: { ...plan, requested: 7 } };
      },
    }),
    /case plan/,
  );
});
test('independent technical review is bound to the exact diff, docs and criterion oracle', async () => {
  const request = {
    author: 'coder',
    authorKey: coder.publicKey,
    reviewerKey: reviewer.publicKey,
    trustedReviewer: 'reviewer',
    sourceCriteria: ['AC-1'],
    storyHash: digest('story'),
    diffHash: digest('patch'),
    documentationHash: digest('docs'),
  };
  const e = decision('review', reviewRequestHash(decision('review'), request));
  const verdict: ReviewVerdict = {
    version: 1,
    project: 'sample',
    storyRevision: '42@7',
    candidateSha: reviewedSha,
    requestHash: e.artifactSha256,
    receipt: digest(approvalBytes(e)),
    storyHash: digest('story'),
    diffHash: digest('patch'),
    documentationHash: digest('docs'),
    reviewer: 'reviewer',
    criteria: [{ id: 'AC-1', passed: true, oracle: 'Title remains saved', evidence: 'assertion-1' }],
    blockingFindings: [],
  };
  let artifact: ReviewArtifact | undefined;
  const run = await dispatchApproved(
    e,
    sign(null, approvalBytes(e), owner.privateKey),
    owner.publicKey,
    {
      ...host,
      async reviewArtifact() {
        return artifact!;
      },
    },
    {
      async applyExact() {
        artifact = { ...request, verdict, signature: sign(null, reviewBytes(verdict), reviewer.privateKey) };
        return 'accepted';
      },
    },
    new Date('2026-12-10'),
  );
  assert.equal(run.next, 'pull-request');
  const issued = artifact!;
  for (const change of [
    { diffHash: digest('updated assertion') },
    { authorKey: reviewer.publicKey },
    { sourceCriteria: ['AC-2'] },
  ]) {
    assert.equal(
      (
        await dispatch(e, {
          async reviewArtifact() {
            return { ...issued, ...change };
          },
        })
      ).next,
      'author',
    );
  }
});
test('squash requires gated local, CI and health on the merged SHA; drift blocks deployment', async () => {
  const checked: Phase[] = [];
  const final = { approvedMergeSha: mergedSha, branchHead: mergedSha };
  const store: Partial<ReceiptStore> = {
    async currentFinalCandidate() {
      return final;
    },
    async mergedCandidate() {
      return { parentCandidate: reviewedSha, branchHead: mergedSha, mergedSha };
    },
    async verifiedReleaseInputs(e) {
      checked.push(e.phase);
      const target = {
        sha: e.candidateSha,
        repo: 'owner/sample',
        buildDigest: digest('build'),
        environment: 'qa',
        selectionHash: digest(JSON.stringify(['C1'])),
        configHash: digest('configuration'),
        toolchainHash: digest('version'),
      };
      const run: Evidence = {
        target,
        lane: 'local',
        complete: true,
        qualityPassed: true,
        cleanupPassed: true,
        reportPassed: true,
        results: [{ id: 'C1', status: 'passed', attempts: 1 }],
      };
      return { project: 'sample', target, requiredIds: ['C1'], local: run, ci: { ...run, lane: 'ci' } };
    },
  };
  const phases = ['merge', 'final-local', 'final-ci', 'final-health', 'deploy'] as const;
  const next = ['final-local', 'final-ci', 'final-health', 'deploy', 'observe'];
  for (const [index, phase] of phases.entries()) {
    const result = await dispatch(
      decision(phase, digest('artifact'), phase === 'merge' ? reviewedSha : mergedSha),
      store,
    );
    assert.equal(result.next, next[index]);
  }
  assert.deepEqual(checked, ['merge', 'final-health', 'deploy']);
  assert.equal((await dispatch(decision('final-ci', digest('artifact'), mergedSha), store, 'failed')).next, 'diagnose');
  final.branchHead = 'c'.repeat(40);
  await assert.rejects(dispatch(decision('deploy', digest('artifact'), mergedSha), store), /superseded/);
});
test('diagnosis follows the approved recovery and emits an incident when blocked', async () => {
  const e = decision('diagnose');
  assert.equal(
    (
      await dispatch(e, {
        async diagnosisRoute() {
          return 'explore';
        },
      })
    ).next,
    'explore',
  );
  let saved = '';
  assert.equal(
    (
      await dispatch(e, {
        async finish(_r, _o, _n, _m, details) {
          saved = details?.incident?.outcome ?? '';
        },
      })
    ).next,
    'blocked',
  );
  assert.equal(saved, 'blocked');
});
