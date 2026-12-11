import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import {
  LocalApprovalBroker,
  manifestDigest,
  type BrokerAction,
  type BrokerHost,
  type BrokerManifest,
  type EffectAdapter,
} from '../src/broker.ts';
import { dispatchApproved, nextPhase } from '../src/orchestrator.ts';
import { approvalBytes, digest, type ChangeEnvelope, type Phase } from '../src/policy.ts';

const action = (id: string, kind: BrokerAction['kind'] = 'ordinary'): BrokerAction => ({
  id,
  kind,
  tool: 'qa.mock',
  destination: 'sandbox/tenant-a',
  argsJson: '{}',
  ...(kind === 'ordinary' ? {} : { resource: 'owned-record-A' }),
});
function fixture(t: TestContext, actions: BrokerAction[], maxEffects = actions.length, adapter?: EffectAdapter) {
  const directory = mkdtempSync(join(tmpdir(), 'qa-control-'));
  const database = join(directory, 'broker.db');
  const clock = { time: new Date('2030-01-01T12:00:00Z') };
  const keys = generateKeyPairSync('ed25519');
  const calls: string[] = [];
  const host: BrokerHost = {
    ownerId: 'owner',
    ownerKey: keys.publicKey,
    now: () => clock.time,
    permits: (_: ChangeEnvelope, a: BrokerAction) => a.destination === 'sandbox/tenant-a',
    adapters: new Map<string, EffectAdapter>([
      [
        'qa.mock',
        adapter ?? {
          async apply(a) {
            calls.push(a.id);
          },
          async lookup() {
            return 'unknown';
          },
        },
      ],
    ]),
  };
  const broker = new LocalApprovalBroker(database, host);
  t.after(() => {
    broker.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const manifest: BrokerManifest = {
    stream: 'project/story-17',
    maxEffects,
    cleanupUntil: '2030-01-01T12:10:00Z',
    actions,
  };
  const envelope: ChangeEnvelope = {
    project: 'project',
    ownerId: 'owner',
    phase: 'foundation',
    previousReceipt: 'GENESIS',
    storyRevision: 'work-17-r1',
    expiresAt: '2030-01-01T12:01:00Z',
    scopeSha256: manifestDigest(manifest),
    candidateSha: 'a'.repeat(40),
    nonce: randomUUID(),
    artifactSha256: digest('synthetic artifact'),
  };
  const signature = (e: ChangeEnvelope) => sign(null, approvalBytes(e), keys.privateKey);
  const receipt = broker.register(envelope, signature(envelope), manifest);
  return { directory, database, clock, keys, calls, host, broker, manifest, envelope, signature, receipt };
}
test('dispatches a signed foundation action through the durable broker and consumes it once', async (t) => {
  const f = fixture(t, [action('read')]);
  const run = await dispatchApproved(
    f.envelope,
    f.signature(f.envelope),
    f.keys.publicKey,
    f.broker,
    {
      async applyExact(receipt) {
        await f.broker.invoke(receipt, 'read');
        await f.broker.invoke(receipt, 'read');
        return 'accepted';
      },
    },
    f.clock.time,
  );
  assert.equal(run.next, 'intake');
  assert.deepEqual(f.calls, ['read']);
  assert.equal(f.broker.status(f.receipt).state, 'finished');
  assert.equal(f.broker.status(f.receipt).outcome, 'accepted');
  assert.equal(await f.broker.claim(f.envelope, f.receipt), 'conflict');
  const next = { ...f.envelope, nonce: randomUUID(), phase: 'intake' as const, previousReceipt: f.receipt };
  assert.doesNotThrow(() => f.broker.register(next, f.signature(next), f.manifest));
  assert.throws(
    () => f.broker.register({ ...next, previousReceipt: 'b'.repeat(64) }, f.signature(next), f.manifest),
    /signature/,
  );
});
test('two separate Node processes racing to claim a grant produce exactly one connector call', async (t) => {
  const f = fixture(t, [action('click')]);
  const log = join(f.directory, 'effects.log');
  const source = [
    "import { createPublicKey } from 'node:crypto';",
    "import { appendFileSync } from 'node:fs';",
    'import { LocalApprovalBroker } from ' + JSON.stringify(new URL('../src/broker.ts', import.meta.url).href) + ';',
    'const [db, key, env, receipt, log] = process.argv.slice(1);',
    "const adapter = { async apply() { appendFileSync(log,'effect\\n'); }, async lookup() {return 'unknown';} };",
    "const broker = new LocalApprovalBroker(db, {ownerId:'owner', ownerKey:createPublicKey(key), now:()=>new Date('2030-01-01T12:00:00Z'), permits:()=>true, adapters:new Map([['qa.mock',adapter]])});",
    "process.on('message', async () => { try { const result = await broker.claim(JSON.parse(env),receipt); if (result === 'claimed') await broker.invoke(receipt,'click'); process.stdout.write(result); } finally {broker.close();process.disconnect();} });",
    "process.send('ready');",
  ].join('\n');
  const workers = Array.from({ length: 2 }, () =>
    spawn(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        source,
        f.database,
        String(f.keys.publicKey.export({ format: 'pem', type: 'spki' })),
        JSON.stringify(f.envelope),
        f.receipt,
        log,
      ],
      { stdio: ['ignore', 'pipe', 'pipe', 'ipc'] },
    ),
  );
  t.after(() => workers.forEach((w) => w.kill()));
  const settled = workers.map(
    (w) =>
      new Promise<string>((resolve, reject) => {
        let stdout = '';
        let stderr = '';
        w.stdout!.on('data', (chunk) => (stdout += chunk));
        w.stderr!.on('data', (chunk) => (stderr += chunk));
        w.once('error', reject);
        w.once('close', (code) => (code === 0 ? resolve(stdout) : reject(new Error(stderr))));
      }),
  );
  await Promise.all(
    workers.map(
      (w) =>
        new Promise<void>((resolve, reject) => {
          w.once('message', () => resolve());
          w.once('error', reject);
          w.once('exit', () => reject(new Error('Worker exited before claiming')));
        }),
    ),
  );
  workers.forEach((w) => w.send('claim'));
  assert.deepEqual((await Promise.all(settled)).sort(), ['claimed', 'conflict']);
  assert.equal(readFileSync(log, 'utf8'), 'effect\n');
});
test('per-effect scope, owner, signed arguments and budgets are checked independently', async (t) => {
  const f = fixture(t, [action('ready'), { ...action('extra'), optional: true }], 1);
  const different = { ...f.manifest, actions: [{ ...action('ready'), argsJson: '{"different":true}' }] };
  assert.throws(() => f.broker.register(f.envelope, f.signature(f.envelope), different), /Unapproved manifest/);
  const other = { ...f.envelope, ownerId: 'second' };
  assert.throws(() => f.broker.register(other, f.signature(other), f.manifest), /Unapproved manifest/);
  const changed = { ...f.manifest, actions: [{ ...action('ready'), destination: 'sandbox/other' }] };
  const foreign = { ...f.envelope, scopeSha256: manifestDigest(changed) };
  assert.throws(() => f.broker.register(foreign, f.signature(foreign), changed), /grant denied/);
  await f.broker.claim(f.envelope, f.receipt);
  await assert.rejects(f.broker.invoke(f.receipt, 'unknown'), /scope/);
  await assert.rejects(f.broker.finish(f.receipt, 'accepted', 'intake'), /incomplete/);
  await f.broker.invoke(f.receipt, 'ready');
  await assert.rejects(f.broker.invoke(f.receipt, 'extra'), /budget/);
  assert.deepEqual(f.calls, ['ready']);
});
for (const reason of ['expiry', 'revocation']) {
  test(reason + ' prevents new effects but allows only the recorded allocation to be cleaned', async (t) => {
    const f = fixture(t, [action('allocated', 'seed'), action('normal'), action('cleanup', 'cleanup')]);
    await f.broker.claim(f.envelope, f.receipt);
    await assert.rejects(f.broker.invoke(f.receipt, 'cleanup'), /Owned allocation required/);
    await f.broker.invoke(f.receipt, 'allocated');
    if (reason === 'expiry') f.clock.time = new Date(f.envelope.expiresAt);
    else f.broker.revoke(f.receipt);
    await assert.rejects(f.broker.invoke(f.receipt, 'normal'), /expired or revoked/);
    await assert.rejects(f.broker.finish(f.receipt, 'failed', 'blocked'), /Outstanding owned resource/);
    await f.broker.invoke(f.receipt, 'cleanup');
    await f.broker.finish(f.receipt, 'failed', 'blocked', undefined, {
      incident: { version: 1, receipt: f.receipt, phase: 'foundation', outcome: 'failed' },
    });
    assert.deepEqual(f.calls, ['allocated', 'cleanup']);
    const journal = f.broker.incidentsAfter();
    assert.equal(journal[0]?.incident.receipt, f.receipt);
    assert.deepEqual(f.broker.incidentsAfter(journal[0]!.cursor), []);
  });
}
test('a replacement broker reconciles an ambiguous provider response without replaying the effect', async (t) => {
  const applied = new Set<string>();
  const f = fixture(t, [action('record')], 1, {
    async apply(_, key) {
      applied.add(key);
      throw new Error('Provider response lost');
    },
    async lookup(_, key) {
      return applied.has(key) ? 'applied' : 'unknown';
    },
  });
  await f.broker.claim(f.envelope, f.receipt);
  await assert.rejects(f.broker.invoke(f.receipt, 'record'), /response lost/);
  const replacement = new LocalApprovalBroker(f.database, f.host);
  try {
    assert.equal(replacement.status(f.receipt).state, 'reconcile');
    await assert.rejects(replacement.finish(f.receipt, 'failed', 'blocked'), /Unresolved/);
    assert.equal(await replacement.recoverEffect(f.receipt, 'record'), 'applied');
    await replacement.finish(f.receipt, 'failed', 'blocked');
  } finally {
    replacement.close();
  }
  assert.equal(applied.size, 1);
});
for (const route of ['merge', 'recover', 'rework'])
  test(route + ' binds the case plan, independent review and candidate throughout the release', async (t) => {
    const f = fixture(t, []);
    const mergedSha = 'b'.repeat(40);
    const phases: Phase[] = [
      'foundation',
      'intake',
      'cases',
      'explore',
      'author',
      'review',
      'pull-request',
      'local',
      'ci',
      'health',
      'merge',
    ];
    let parentReceipt = 'GENESIS';
    for (const phase of phases) {
      const postReview = ['pull-request', 'local', 'ci', 'health', 'merge'].includes(phase);
      const manifest = {
        ...f.manifest,
        ...(phase === 'merge' ? { maxEffects: 1, actions: [action('merge-pr')] } : {}),
        ...(phase === 'review' || postReview
          ? { casePlanHash: f.broker.casePlanAnchor(f.manifest.stream).casePlanHash }
          : {}),
        ...(postReview ? { reviewReceipt: f.broker.reviewAnchor(f.manifest.stream).receipt } : {}),
      };
      const envelope = {
        ...f.envelope,
        phase,
        nonce: randomUUID(),
        previousReceipt: parentReceipt,
        scopeSha256: manifestDigest(manifest),
      };
      if (postReview) {
        const staleManifest = { ...manifest, casePlanHash: digest('changed plan') };
        for (const stale of [
          { ...envelope, candidateSha: 'c'.repeat(40) },
          { ...envelope, storyRevision: 'changed' },
          { ...envelope, scopeSha256: manifestDigest(staleManifest) },
        ]) {
          assert.throws(
            () =>
              f.broker.register(
                stale,
                f.signature(stale),
                stale.scopeSha256 === envelope.scopeSha256 ? manifest : staleManifest,
              ),
            /Reviewed candidate/,
          );
        }
      }
      const receipt = f.broker.register(envelope, f.signature(envelope), manifest);
      assert.equal(await f.broker.claim(envelope, receipt), 'claimed');
      if (phase === 'ci' && route === 'rework') {
        await f.broker.finish(receipt, 'failed', 'diagnose');
        assert.equal(f.broker.incidentsAfter()[0]?.incident.outcome, 'failed');
        const diagnostic = { ...f.envelope, phase: 'diagnose' as const, previousReceipt: receipt, nonce: randomUUID() };
        const diagnosisReceipt = f.broker.register(diagnostic, f.signature(diagnostic), f.manifest);
        await f.broker.claim(diagnostic, diagnosisReceipt);
        await f.broker.finish(diagnosisReceipt, 'accepted', 'author');
        assert.throws(() => f.broker.reviewAnchor(f.manifest.stream), /independent review/);
        return;
      }
      if (phase === 'author')
        await assert.rejects(f.broker.finish(receipt, 'accepted', 'pull-request'), /cannot be skipped/);
      if (phase === 'review')
        await assert.rejects(f.broker.finish(receipt, 'accepted', 'pull-request'), /verdict digest/);
      if (phase === 'merge') {
        await f.broker.invoke(receipt, 'merge-pr');
        await assert.rejects(
          f.broker.finish(receipt, 'accepted', 'deploy', undefined, { nextCandidateSha: mergedSha }),
          /Final verification/,
        );
        await assert.rejects(f.broker.finish(receipt, 'accepted', 'final-local'), /merge candidate/);
        const verdict = f.broker.reviewAnchor(f.manifest.stream);
        assert.equal(verdict.reviewArtifactHash, f.envelope.artifactSha256);
        assert.equal(verdict.reviewVerdictSha256, digest('signed verdict'));
        if (route === 'recover') {
          await f.broker.reconcile(receipt);
          assert.throws(() => f.broker.mergeAnchor(f.manifest.stream), /Accepted merge required/);
          let branchHead = 'd'.repeat(40);
          f.host.confirmMerge = async (original, approvedAction, returnedReceipt, key) => {
            assert.equal(approvedAction.id, 'merge-pr');
            return {
              parentCandidate: original.candidateSha,
              receipt: returnedReceipt,
              operationKey: key,
              mergedSha,
              branchHead,
            };
          };
          await assert.rejects(f.broker.recoverMerge(receipt, 'merge-pr'), /evidence mismatch/);
          branchHead = mergedSha;
          await f.broker.recoverMerge(receipt, 'merge-pr');
          await assert.rejects(f.broker.recoverMerge(receipt, 'merge-pr'), /Unconfirmed merge/);
          assert.deepEqual(f.calls, ['merge-pr']);
          parentReceipt = receipt;
          continue;
        }
      }
      await f.broker.finish(
        receipt,
        'accepted',
        nextPhase(phase, 'accepted'),
        undefined,
        phase === 'merge'
          ? { nextCandidateSha: mergedSha }
          : phase === 'review'
            ? { reviewVerdictSha256: digest('signed verdict') }
            : undefined,
      );
      parentReceipt = receipt;
    }
    assert.deepEqual(f.broker.mergeAnchor(f.manifest.stream), {
      receipt: parentReceipt,
      project: f.envelope.project,
      parentCandidate: f.envelope.candidateSha,
      mergedSha,
    });
    const stale = { ...f.envelope, phase: 'final-local' as const, nonce: randomUUID(), previousReceipt: parentReceipt };
    assert.throws(() => f.broker.register(stale, f.signature(stale), f.manifest), /candidate mismatch/);
    const otherStream = { ...f.manifest, stream: 'project/story-18' };
    const other = { ...stale, candidateSha: mergedSha, scopeSha256: manifestDigest(otherStream) };
    assert.throws(() => f.broker.register(other, f.signature(other), otherStream), /Stale phase or parent/);
    for (const phase of ['final-local', 'final-ci', 'final-health', 'deploy'] as const) {
      const envelope = {
        ...stale,
        phase,
        candidateSha: mergedSha,
        nonce: randomUUID(),
        previousReceipt: parentReceipt,
      };
      const receipt = f.broker.register(envelope, f.signature(envelope), f.manifest);
      assert.equal(await f.broker.claim(envelope, receipt), 'claimed');
      await f.broker.finish(receipt, 'accepted', nextPhase(phase, 'accepted'));
      parentReceipt = receipt;
    }
  });
test('only confirmed absent cleanup can be resumed with the same provider and ownership keys', async (t) => {
  const ownership: string[] = [];
  const cleanupKeys: string[] = [];
  const f = fixture(t, [action('seed', 'seed'), action('clean', 'cleanup')], 1, {
    async apply(a, key, owner) {
      ownership.push(owner!);
      if (a.kind === 'cleanup') {
        cleanupKeys.push(key);
        if (cleanupKeys.length === 1) throw new Error('Interrupted cleanup');
      }
    },
    async lookup() {
      return 'absent';
    },
  });
  await f.broker.claim(f.envelope, f.receipt);
  await f.broker.invoke(f.receipt, 'seed');
  await assert.rejects(f.broker.invoke(f.receipt, 'clean'), /Interrupted cleanup/);
  await assert.rejects(f.broker.invoke(f.receipt, 'clean'), /reconcile/);
  assert.equal(await f.broker.recoverEffect(f.receipt, 'clean'), 'absent');
  f.broker.revoke(f.receipt);
  await f.broker.invoke(f.receipt, 'clean');
  await f.broker.finish(f.receipt, 'failed', 'blocked');
  assert.equal(cleanupKeys.length, 2);
  assert.equal(new Set(cleanupKeys).size, 1);
  assert.equal(new Set(ownership).size, 1);
});
