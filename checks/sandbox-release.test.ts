import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { manifestDigest, type BrokerAction, type BrokerManifest } from '../src/broker.ts';
import { EvidenceJournal, evidenceBytes } from '../src/evidence.ts';
import { approvalBytes, digest, type ChangeEnvelope, type Evidence, type RunTarget } from '../src/policy.ts';
import { SandboxReleaseAdapter, sandboxDestination, type SandboxReleaseHost } from '../src/sandbox-release.ts';

function rehearsal(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'qa-rollback-rehearsal-'));
  const owner = generateKeyPairSync('ed25519');
  const signers = { local: generateKeyPairSync('ed25519'), ci: generateKeyPairSync('ed25519') };
  const now = new Date('2030-06-01T00:00:00Z');
  const evidence = new EvidenceJournal(
    dir,
    { owner: owner.publicKey, local: signers.local.publicKey, ci: signers.ci.publicKey, maxAgeMs: 60000 },
    () => now.getTime(),
  );
  const mergeReceipt = digest('completed synthetic merge');
  const sha = 'b'.repeat(40);
  const ids = ['smoke'];
  const project = 'release-rehearsal';
  const repo = 'example/local-rehearsal';
  evidence.anchorMerge('private/synthetic', project, repo, sha, mergeReceipt);
  const grants = new Map<string, ReturnType<SandboxReleaseHost['activeGrant']>>();
  const control = { head: sha };
  const target = (buildDigest: string): RunTarget => ({
    repo,
    sha,
    buildDigest,
    environment: 'synthetic-qa',
    selectionHash: digest(JSON.stringify(ids)),
    configHash: digest('rehearsal'),
    toolchainHash: digest('local-node'),
  });
  const host: SandboxReleaseHost = {
    ownerId: 'owner',
    ownerKey: owner.publicKey,
    project,
    repo,
    now: () => now,
    currentHead: () => control.head,
    activeGrant(key) {
      const grant = grants.get(key);
      if (!grant) throw new Error('No active owner grant');
      return grant;
    },
    releaseProof(commit, build, anchor) {
      assert.equal(commit, sha);
      assert.equal(anchor, mergeReceipt);
      return evidence.verifiedReleaseInputs(project, target(build), ids, mergeReceipt);
    },
  };
  const adapter = new SandboxReleaseAdapter(dir, host);
  t.after(() => {
    adapter.close();
    evidence.close();
    rmSync(dir, { recursive: true, force: true });
  });
  function run(build: string, failedCi = false) {
    for (const lane of ['local', 'ci'] as const) {
      const ticket = evidence.registerRun(project, target(build), ids, lane, randomUUID(), 1, mergeReceipt);
      const record: Evidence = {
        lane,
        target: target(build),
        complete: true,
        qualityPassed: true,
        cleanupPassed: true,
        reportPassed: true,
        results: [{ id: 'smoke', status: failedCi && lane === 'ci' ? 'failed' : 'passed', attempts: 1 }],
      };
      const report = Buffer.from(JSON.stringify(record));
      evidence.recordRun(
        ticket,
        record,
        report,
        sign(null, evidenceBytes(ticket, record, digest(report)), signers[lane].privateKey),
      );
    }
  }
  function decision(
    tool: 'release.apply' | 'release.rollback',
    expectedCurrent: string,
    nextDigest: string,
    anchorReceipt: string,
  ) {
    const action: BrokerAction = {
      id: 'apply',
      tool,
      destination: sandboxDestination,
      kind: 'ordinary',
      argsJson: JSON.stringify({ expectedCurrent, nextDigest, anchorReceipt }),
    };
    const manifest: BrokerManifest = {
      stream: 'private/synthetic',
      maxEffects: 1,
      cleanupUntil: '2030-06-01T00:10:00Z',
      actions: [action],
    };
    const envelope: ChangeEnvelope = {
      project,
      phase: tool === 'release.apply' ? 'deploy' : 'observe',
      storyRevision: 'synthetic-1',
      artifactSha256: nextDigest,
      candidateSha: sha,
      previousReceipt: tool === 'release.apply' ? digest('final-health') : anchorReceipt,
      scopeSha256: manifestDigest(manifest),
      ownerId: 'owner',
      expiresAt: '2030-06-01T00:05:00Z',
      nonce: randomUUID(),
    };
    const signature = sign(null, approvalBytes(envelope), owner.privateKey);
    const receipt = digest(approvalBytes(envelope));
    const key = digest(JSON.stringify([receipt, action.id]));
    grants.set(key, { envelope, signature, manifest });
    return { action, key, receipt };
  }
  return { adapter, dir, host, control, grants, mergeReceipt, run, decision };
}

test('rehearse signed promotion, separate owner-approved rollback, smoke and read-only recovery', async (t) => {
  const f = rehearsal(t),
    a = f.adapter;
  const original = a.deployed().buildDigest;
  const next = a.stage({ version: 'rc-1', healthStatus: 200, welcomeText: 'Ready' });
  f.run(next);
  const promotion = f.decision('release.apply', original, next, f.mergeReceipt);
  await a.apply(promotion.action, promotion.key);
  assert.deepEqual(a.smoke(), { buildDigest: next, version: 'rc-1', healthy: true });
  assert.equal(a.deployed().deploymentReceipt, promotion.receipt);
  const wrongReceipt = f.decision('release.rollback', next, original, digest('different deployment'));
  await assert.rejects(a.apply(wrongReceipt.action, wrongReceipt.key), /original deployment/);
  const other = a.stage({ version: 'unrelated', healthStatus: 200, welcomeText: 'Ready' });
  const wrongRestore = f.decision('release.rollback', next, other, promotion.receipt);
  await assert.rejects(a.apply(wrongRestore.action, wrongRestore.key), /original deployment/);
  assert.equal(a.deployed().buildDigest, next);
  const rollback = f.decision('release.rollback', next, original, promotion.receipt);
  assert.notEqual(rollback.receipt, promotion.receipt);
  await assert.rejects(a.apply(rollback.action, promotion.key), /differs/);
  await a.apply(rollback.action, rollback.key);
  assert.deepEqual(a.smoke(), { buildDigest: original, version: 'baseline', healthy: true });
  const reopened = new SandboxReleaseAdapter(f.dir, f.host);
  try {
    assert.equal(await reopened.lookup(rollback.action, rollback.key), 'applied');
    assert.equal(await reopened.lookup(wrongRestore.action, wrongRestore.key), 'absent');
    await reopened.apply(promotion.action, promotion.key);
    assert.equal(reopened.deployed().buildDigest, original);
  } finally {
    reopened.close();
  }
  assert.throws(() => new SandboxReleaseAdapter(f.dir, { ...f.host, project: 'another-project' }), /another project/);
});

test('stale, unsigned, failing or unhealthy candidates leave the previous deployed digest intact', async (t) => {
  const f = rehearsal(t),
    a = f.adapter;
  const original = a.deployed().buildDigest;
  const next = a.stage({ version: 'stale', healthStatus: 200, welcomeText: 'Ready' });
  const promotion = f.decision('release.apply', original, next, f.mergeReceipt);
  await assert.rejects(a.apply(promotion.action, promotion.key), /Fresh local and CI evidence/);
  f.run(next);
  f.control.head = 'c'.repeat(40);
  await assert.rejects(a.apply(promotion.action, promotion.key), /Verified final candidate/);
  f.control.head = 'b'.repeat(40);
  const grant = f.grants.get(promotion.key)!;
  f.grants.set(promotion.key, { ...grant, signature: Buffer.from('unsigned') });
  await assert.rejects(a.apply(promotion.action, promotion.key), /signature/);
  const failed = a.stage({ version: 'fail-ci', healthStatus: 200, welcomeText: 'Ready' });
  f.run(failed, true);
  const red = f.decision('release.apply', original, failed, f.mergeReceipt);
  await assert.rejects(a.apply(red.action, red.key), /unsuccessful run/);
  const unhealthy = a.stage({ version: 'fail-smoke', healthStatus: 200, welcomeText: 'Loading' });
  f.run(unhealthy);
  const app = f.decision('release.apply', original, unhealthy, f.mergeReceipt);
  await assert.rejects(a.apply(app.action, app.key), /smoke failed/);
  assert.equal(await a.lookup(app.action, app.key), 'absent');
  assert.deepEqual(a.deployed(), { buildDigest: original, deploymentReceipt: null });
  assert.equal(a.smoke().healthy, true);
});
