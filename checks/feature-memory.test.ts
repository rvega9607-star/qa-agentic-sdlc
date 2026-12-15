import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { collectManualRun, openCodingPacket, readFeatureHint, type ManualPlan } from '../src/manual-memory.ts';
import { digest } from '../src/policy.ts';
import type { ManualHandoff } from '../src/ports.ts';

const story = { provider: 'jira', project: 'app', key: 'D1', revision: '1' };
const memory = { tenant: 'tenant-a', contractHash: digest('v1') };
const receipt = digest('first exploration');
const identity = (text: string) => text;

async function setup(t: TestContext) {
  const workspace = await mkdtemp(join(tmpdir(), 'qa-feature-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const plan: ManualPlan = {
    workspace,
    caseIds: ['C1', 'C2'],
    automationIds: ['C1'],
    scope: {
      project: 'demo',
      story,
      storyRevision: 'D1@1',
      feature: 'drafts',
      appBuild: 'build',
      environment: 'qa',
      contextHash: digest('editor'),
      planHash: digest('first plan'),
      memory,
    },
    verification: {
      seededCases: [],
      redactText: identity,
      fixtures: {
        async createOwned() {
          throw new Error('Unexpected seed');
        },
        async retireOwned() {
          throw new Error('Unexpected cleanup');
        },
        async isAbsent() {
          return true;
        },
      },
    },
  };
  const observe = async (caseId: string): Promise<ManualHandoff> => ({
    story,
    appBuild: 'build',
    caseId,
    outcome: 'passed',
    expected: 'private value',
    actual: 'private value',
    dataRecipe: 'private recipe',
    privateEvidenceIds: ['private-proof'],
    cleanup: 'not-needed',
    steps: [
      {
        routeTemplate: '/drafts/:id?token=private',
        action: 'click',
        locator: 'button:Save',
        visibleBefore: 'private title',
        visibleAfter: 'private toast',
        state: { field: 'draft', evidence: 'inferred', reference: 'private state' },
        request: { method: 'PATCH', pathTemplate: '/api/drafts/:id#private', status: 200 },
      },
    ],
  });
  return { plan, observe };
}

test('a different story may reuse a scoped hint but still needs its own coding evidence', async (t) => {
  const { plan, observe } = await setup(t);
  const { reference } = await collectManualRun(plan, receipt, observe);
  const next = {
    ...plan,
    scope: { ...plan.scope, story: { ...story, key: 'D2' }, storyRevision: 'D2@1', planHash: digest('second plan') },
  };
  const hint = await readFeatureHint(next, reference, 'C1', (text) => text.replace('Save', '[masked]'));
  assert.match(hint.evidenceHash, /^[0-9a-f]{64}$/);
  assert.deepEqual(hint.steps, [
    {
      routeTemplate: '/drafts/:id',
      action: 'click',
      locator: 'button:[masked]',
      request: { method: 'PATCH', pathTemplate: '/api/drafts/:id', status: 200 },
    },
  ]);
  assert.ok(!JSON.stringify(hint).includes('private'));
  await assert.rejects(openCodingPacket(next, reference), /stale/);
  await assert.rejects(readFeatureHint(next, reference, 'C2', identity), /outside/);
  for (const change of [
    { memory: undefined },
    { memory: { ...memory, tenant: 'tenant-b' } },
    { memory: { ...memory, contractHash: digest('v2') } },
    { feature: 'list' },
    { project: 'other' },
    { story: { ...story, provider: 'ado' } },
    { story: { ...story, project: 'other' } },
    { environment: 'staging' },
    { contextHash: digest('admin') },
    { appBuild: 'build-b' },
  ]) {
    await assert.rejects(
      readFeatureHint({ ...next, scope: { ...next.scope, ...change } }, reference, 'C1', identity),
      /outside|disabled/,
    );
  }
});

test('offline, failed, oversized and tampered observations cannot supply feature memory', async (t) => {
  const { plan, observe } = await setup(t);
  await assert.rejects(collectManualRun({ ...plan, verification: undefined }, receipt, observe), /verified fixtures/);
  const failed = await collectManualRun(plan, digest('failed'), async (id) => ({
    ...(await observe(id)),
    outcome: 'failed',
  }));
  await assert.rejects(readFeatureHint(plan, failed.reference, 'C1', identity), /incomplete/);
  const large = await collectManualRun(plan, digest('large'), async (id) => {
    const record = await observe(id);
    record.steps[0]!.locator = 'x'.repeat(16385);
    return record;
  });
  await assert.rejects(readFeatureHint(plan, large.reference, 'C1', identity), /budget/);
  const { reference } = await collectManualRun(plan, receipt, observe);
  const dir = join(plan.workspace, '.qa-private', 'manual', reference.scopeHash, receipt);
  await writeFile(join(dir, 'case-' + digest('C1') + '.json'), '{}');
  await assert.rejects(readFeatureHint(plan, reference, 'C1', identity), /case integrity/);
  await writeFile(join(dir, 'index.json'), '{}');
  await assert.rejects(readFeatureHint(plan, reference, 'C1', identity), /index integrity/);
});

test('feature memory needs the original private cleanup journal even after a successful run', async (t) => {
  const { plan, observe } = await setup(t);
  const { reference } = await collectManualRun(plan, receipt, observe);
  await rm(join(plan.workspace, '.qa-private', 'fixtures'), { recursive: true });
  await assert.rejects(readFeatureHint(plan, reference, 'C1', identity), /database|open/i);
});
