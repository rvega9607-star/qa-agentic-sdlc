import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collectManualRun, openCodingPacket, type ManualPlan, type ManualReference } from '../src/manual-memory.ts';
import { approvalBytes, digest, type ChangeEnvelope } from '../src/policy.ts';
import { dispatchApproved, type ReceiptStore } from '../src/orchestrator.ts';
import type { ManualHandoff } from '../src/ports.ts';

const story = { provider: 'speckit', project: 'fixtures', key: 'DRAFT-17', revision: '2' };
const receipt = digest('synthetic exploration receipt');
async function setup(t: TestContext): Promise<ManualPlan> {
  const workspace = await mkdtemp(join(tmpdir(), 'qa-handoff-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  return { workspace, caseIds: ['C1', 'E1'], scope: { project: 'demo', storyRevision: 'DRAFT-17/2', story,
    feature: 'drafts', appBuild: 'build-A', environment: 'qa', planHash: digest('approved cases'), contextHash: digest('qa/editor/tenant-A') } };
}
function observed(id: string): ManualHandoff {
  return { story, appBuild: 'build-A', caseId: id, outcome: 'passed', expected: 'Saved', actual: 'Saved',
    steps: [{ routeTemplate: '/drafts/:id', action: 'click', locator: 'button:Save', visibleBefore: 'Editing', visibleAfter: 'Saved' }],
    dataRecipe: 'One owned draft', cleanup: 'verified', privateEvidenceIds: [] };
}
function folder(plan: ManualPlan, ref: ManualReference) {
  return join(plan.workspace, '.qa-private', 'manual', ref.scopeHash, ref.receipt);
}

test('saves per-case observations and loads only the case requested by the coder', async t => {
  const plan = await setup(t);
  const run = await collectManualRun(plan, receipt, async id => ({ ...observed(id), rawHeaders: 'must never persist' }));
  const dir = folder(plan, run.reference);
  const index = await readFile(join(dir, 'index.json'), 'utf8');
  assert.equal(index.includes('button:Save'), false);
  const c1 = join(dir, 'case-' + digest('C1') + '.json');
  assert.equal((await readFile(c1, 'utf8')).includes('rawHeaders'), false);
  await writeFile(join(dir, 'case-' + digest('E1') + '.json'), 'corrupted');
  const packet = await openCodingPacket(plan, run.reference);
  assert.deepEqual(await packet.readCase('C1'), observed('C1'));
  await assert.rejects(packet.readCase('E1'), /integrity/);
  await assert.rejects(packet.readCase('../other'), /outside/);
});
test('rejects stale context and a changed or incomplete index', async t => {
  const plan = await setup(t);
  const { reference } = await collectManualRun(plan, receipt, async id => observed(id));
  for (const change of [{ appBuild: 'build-B' }, { environment: 'staging' }, { storyRevision: 'DRAFT-17/3' },
    { planHash: digest('new plan') }, { contextHash: digest('different tenant') }]) {
    await assert.rejects(openCodingPacket({ ...plan, scope: { ...plan.scope, ...change } }, reference), /stale/);
  }
  await assert.rejects(openCodingPacket({ ...plan, caseIds: ['E1'] }, reference), /incomplete/);
  await writeFile(join(folder(plan, reference), 'index.json'), '{}');
  await assert.rejects(openCodingPacket(plan, reference), /integrity/);
});
test('failed cleanup persists for diagnosis and prevents authoring', async t => {
  const plan = await setup(t);
  let visits = 0;
  const run = await collectManualRun(plan, receipt, async id => { visits++; return { ...observed(id), cleanup: 'failed' }; });
  assert.equal(visits, 1);
  assert.equal(run.outcome, 'failed');
  assert.equal((await readdir(folder(plan, run.reference))).length, 2);
  await assert.rejects(openCodingPacket(plan, run.reference), /incomplete|blocked/);
});
test('worker interruption preserves completed cases and prevents silent replay', async t => {
  const plan = await setup(t);
  await assert.rejects(collectManualRun(plan, receipt, async id => {
    if (id === 'E1') throw new Error('Observer interrupted');
    return observed(id);
  }), /Observer interrupted/);
  const parent = join(plan.workspace, '.qa-private', 'manual');
  const [scope] = await readdir(parent);
  const files = await readdir(join(parent, scope!, receipt));
  assert.deepEqual(files, ['case-' + digest('C1') + '.json']);
  let repeated = false;
  await assert.rejects(collectManualRun(plan, receipt, async id => { repeated = true; return observed(id); }), /EEXIST/);
  assert.equal(repeated, false);
});
test('approved explore and author dispatch exchange a durable reference without another browser call', async t => {
  const plan = await setup(t);
  const keys = generateKeyPairSync('ed25519');
  let ref: ManualReference | undefined;
  let visits = 0;
  const store: ReceiptStore = {
    async claim() { return 'claimed'; }, async finish(_r, _o, _n, manual) { if (manual) ref = manual; },
    async reconcile() {}, async manualPlan() { return plan; }, async manualReferenceForAuthor() { return ref!; },
  };
  const now = new Date('2026-12-10T00:00:00Z');
  function envelope(phase: ChangeEnvelope['phase'], previousReceipt: string): ChangeEnvelope {
    return { phase, project: plan.scope.project, storyRevision: plan.scope.storyRevision, candidateSha: 'a'.repeat(40),
      previousReceipt, artifactSha256: digest('approved artifact'), scopeSha256: digest('approved action scope'),
      ownerId: 'human', nonce: 'unique-test-nonce-' + phase, expiresAt: '2030-01-01T00:00:00Z' };
  }
  const explore = envelope('explore', digest('prior decision'));
  const explored = await dispatchApproved(explore, sign(null, approvalBytes(explore), keys.privateKey), keys.publicKey, store, {
    async observeCase(_r, _e, id) { visits++; return observed(id); },
    async applyExact() { throw new Error('Exploration must use the recorder'); },
  }, now);
  assert.equal(explored.next, 'author');
  const author = envelope('author', explored.receipt);
  const authored = await dispatchApproved(author, sign(null, approvalBytes(author), keys.privateKey), keys.publicKey, store, {
    async applyExact(_r, _e, _roles, packet) {
      assert.deepEqual(packet?.caseIds, plan.caseIds);
      assert.equal((await packet!.readCase('C1')).actual, 'Saved');
      return 'accepted';
    },
  }, now);
  assert.equal(authored.next, 'review');
  assert.equal(visits, 2);
});
