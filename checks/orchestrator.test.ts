import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { approvalBytes, digest, type ChangeEnvelope } from '../src/policy.ts';
import { dispatchApproved, nextPhase, type ReceiptStore } from '../src/orchestrator.ts';

function scenario() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const envelope: ChangeEnvelope = {
    project: 'example',
    storyRevision: 'R1',
    phase: 'intake',
    artifactSha256: digest('plan'),
    candidateSha: 'a'.repeat(40),
    previousReceipt: digest('cases'),
    scopeSha256: digest('action manifest'),
    ownerId: 'human',
    nonce: 'single-use-receipt-01',
    expiresAt: '2030-01-01T00:00:00Z',
  };
  const signature = sign(null, approvalBytes(envelope), privateKey);
  const consumed = new Set<string>();
  const unresolved: string[] = [];
  const store: ReceiptStore = {
    async claim(e) {
      if (consumed.has(e.nonce)) return 'conflict';
      consumed.add(e.nonce);
      return 'claimed';
    },
    async finish() {},
    async reconcile(r) {
      unresolved.push(r);
    },
  };
  return { publicKey, envelope, signature, store, unresolved, now: new Date('2026-12-10T00:00:00Z') };
}
test('concurrent submission dispatches the same approval once', async () => {
  const s = scenario();
  let effects = 0;
  const call = () =>
    dispatchApproved(
      s.envelope,
      s.signature,
      s.publicKey,
      s.store,
      {
        async applyExact() {
          effects++;
          return 'accepted';
        },
      },
      s.now,
    );
  const results = await Promise.allSettled([call(), call()]);
  assert.equal(effects, 1);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
});
test('an ambiguous connector error goes to reconciliation', async () => {
  const s = scenario();
  const call = () =>
    dispatchApproved(
      s.envelope,
      s.signature,
      s.publicKey,
      s.store,
      {
        async applyExact() {
          throw new Error('Connection lost after dispatch');
        },
      },
      s.now,
    );
  await assert.rejects(call, /Connection lost/);
  await assert.rejects(call, /Consumed/);
  assert.equal(s.unresolved.length, 1);
});
test('failed reviews and CI follow correction routes; product defects block', () => {
  assert.equal(nextPhase('review', 'failed'), 'author');
  assert.equal(nextPhase('ci', 'failed'), 'diagnose');
  assert.equal(nextPhase('explore', 'product-defect'), 'blocked');
  assert.equal(nextPhase('learn', 'accepted'), 'closed');
});
test('even an owner-signed deploy cannot dispatch without independent release evidence', async () => {
  const s = scenario();
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const envelope = { ...s.envelope, phase: 'deploy' as const };
  let effects = 0;
  await assert.rejects(
    dispatchApproved(
      envelope,
      sign(null, approvalBytes(envelope), privateKey),
      publicKey,
      s.store,
      {
        async applyExact() {
          effects++;
          return 'accepted';
        },
      },
      s.now,
    ),
    /Release evidence rejected/,
  );
  assert.equal(effects, 0);
});
