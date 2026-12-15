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
import {
  reviewBytes,
  reviewRequestHash,
  type ReviewArtifact,
  type ReviewRequest,
  type ReviewVerdict,
} from '../src/phase-artifacts.ts';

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
function signedReview(overrides: Partial<ReviewRequest> = {}, change?: (v: ReviewVerdict) => void) {
  const request = {
    author: 'coder',
    authorKey: coder.publicKey,
    reviewerKey: reviewer.publicKey,
    trustedReviewer: 'reviewer',
    sourceCriteria: ['AC-1'],
    storyHash: digest('story'),
    diffHash: digest('patch'),
    documentationHash: digest('docs'),
    ...overrides,
  };
  const e = decision('review', reviewRequestHash(decision('review'), request));
  const verdict: ReviewVerdict = {
    version: 1,
    project: e.project,
    storyRevision: e.storyRevision,
    candidateSha: e.candidateSha,
    requestHash: e.artifactSha256,
    receipt: digest(approvalBytes(e)),
    storyHash: request.storyHash,
    diffHash: request.diffHash,
    documentationHash: request.documentationHash,
    reviewer: request.trustedReviewer,
    criteria: [{ id: 'AC-1', passed: true, oracle: 'Title remains saved', evidence: 'assertion-1' }],
    blockingFindings: [],
  };
  change?.(verdict);
  const artifact: ReviewArtifact = {
    ...request,
    verdict,
    signature: sign(null, reviewBytes(verdict), reviewer.privateKey),
  };
  return { e, artifact };
}

function review(e: ChangeEnvelope, artifact: ReviewArtifact) {
  return dispatch(e, {
    async reviewArtifact() {
      return artifact;
    },
  });
}

test('a single changed reviewer signature returns an otherwise valid review to author', async () => {
  const { e, artifact } = signedReview();
  let dispatched = false;
  const control = await dispatchApproved(
    e,
    sign(null, approvalBytes(e), owner.privateKey),
    owner.publicKey,
    {
      ...host,
      async reviewArtifact() {
        assert.ok(dispatched);
        return artifact;
      },
    },
    {
      async applyExact() {
        dispatched = true;
        return 'accepted';
      },
    },
    new Date('2026-12-10'),
  );
  assert.equal(control.next, 'pull-request');
  const signature = Buffer.from(artifact.signature);
  signature[0] = signature[0]! ^ 1;
  const result = await review(e, { ...artifact, signature });
  assert.equal(result.next, 'author', 'reviewer signature must block dispatch');
  assert.equal(result.outcome, 'failed');
});

test('independent review rejects drift in the request after owner approval', async () => {
  const { e, artifact } = signedReview();
  for (const change of [
    { diffHash: digest('updated assertion') },
    { authorKey: reviewer.publicKey },
    { sourceCriteria: ['AC-2'] },
    { author: 'different-coder' },
  ]) {
    assert.equal((await review(e, { ...artifact, ...change })).next, 'author');
  }
});

// Sign after changing each input so a bad signature cannot hide a missing business check.
const changes: Record<string, (v: ReviewVerdict) => void> = {
  version: (v) => Object.assign(v, { version: 2 }),
  project: (v) => (v.project = 'another'),
  revision: (v) => (v.storyRevision = '42@8'),
  candidate: (v) => (v.candidateSha = mergedSha),
  receipt: (v) => (v.receipt = receipt),
  request: (v) => (v.requestHash = digest('another request')),
  reviewer: (v) => (v.reviewer = 'other reviewer'),
  story: (v) => (v.storyHash = digest('another story')),
  diff: (v) => (v.diffHash = digest('another diff')),
  documentation: (v) => (v.documentationHash = digest('another guide')),
  criterion: (v) => (v.criteria[0]!.id = 'AC-2'),
  result: (v) => (v.criteria[0]!.passed = false),
  oracle: (v) => (v.criteria[0]!.oracle = ' '),
  evidence: (v) => (v.criteria[0]!.evidence = ' '),
  blocker: (v) => v.blockingFindings.push('unresolved'),
};
for (const [field, change] of Object.entries(changes)) {
  test('rejects an independently signed verdict with invalid ' + field, async () => {
    const { e, artifact } = signedReview({}, change);
    assert.equal((await review(e, artifact)).next, 'author');
  });
}

for (const [field, override] of Object.entries({
  'shared key': { authorKey: reviewer.publicKey },
  'shared identity': { author: 'reviewer' },
  'blank author': { author: ' ' },
  'blank reviewer': { trustedReviewer: ' ' },
  'malformed digest': { storyHash: 'story' },
})) {
  test('rejects a fully signed review request with ' + field, async () => {
    const { e, artifact } = signedReview(override);
    assert.equal((await review(e, artifact)).next, 'author');
  });
}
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
