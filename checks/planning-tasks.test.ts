import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { digest } from '../src/policy.ts';
import type { StorySnapshot } from '../src/ports.ts';
import {
  LocalTaskTracker,
  planningActions,
  planningAdapter,
  requiredPlanningActions,
  sizeTask,
  type TaskReview,
} from '../src/planning-tasks.ts';
import { adoTasks, jiraTasks, ProviderTaskTracker, type TrackerOperations } from '../src/provider-tasks.ts';

const story: StorySnapshot = {
  ref: { provider: 'jira', project: 'DEMO', key: 'DEMO-1', revision: '7' },
  contentHash: digest('accepted story'),
  feature: 'Drafts',
  actors: ['editor'],
  unresolved: [],
  criteria: [{ id: 'AC1', behavior: 'Save a title', oracle: 'Reopened title matches', risk: 'high' }],
};
const rough = { low: 2, likely: 4, high: 8, basis: 'One editor journey with a fresh fixture and review.' };
const review: TaskReview = {
  reviewer: 'qa-lead',
  estimates: {
    'QA Manual Testing': rough,
    'QA Test Case Creation': rough,
    'QA Automation': { low: 0, likely: 0, high: 0, basis: 'Manual-only approved scope.' },
  },
};
const actions = planningActions(story, '7', 'demo-tracker', review);
test('creates three durable children, resumes an interrupted batch and revises estimates in place', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'qa-tasks-'));
  const file = join(dir, 'tracker.sqlite');
  const tracker = new LocalTaskTracker(file);
  const view = new DatabaseSync(file);
  t.after(() => {
    tracker.close();
    view.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const adapter = planningAdapter('demo-tracker', tracker);
  const batch = requiredPlanningActions(actions, story, '7');
  await adapter.apply(batch[0]!, 'initial');
  for (const action of batch) await adapter.apply(action, 'retry');
  assert.equal(view.prepare('SELECT COUNT(*) AS n FROM qa_tasks').get()?.n, 3);
  const next = structuredClone(story);
  next.ref.revision = '8';
  const update = planningActions(next, '8', 'demo-tracker', review);
  for (const action of update) await adapter.apply(action, 'new-review');
  assert.equal(view.prepare('SELECT COUNT(*) AS n FROM qa_tasks').get()?.n, 3);
  assert.equal(view.prepare('SELECT COUNT(*) AS n FROM qa_task_history').get()?.n, 3);
  assert.equal(await adapter.lookup(update[2]!, 'check'), 'applied');
  assert.deepEqual(sizeTask('QA Manual Testing', rough), { hours: 4.25, size: 3 });
  assert.equal(
    JSON.parse(
      String(view.prepare("SELECT body FROM qa_tasks WHERE json_extract(body,'$.name')='QA Automation'").get()?.body),
    ).hours,
    0,
  );
  assert.throws(() => requiredPlanningActions(actions.slice(1), story, '7'));
  assert.throws(() => requiredPlanningActions([actions[0]!, actions[0]!, actions[1]!], story, '7'));
  assert.throws(() => requiredPlanningActions(actions, { ...story, contentHash: digest('other') }, '7'));
  assert.throws(() => planningActions({ ...story, unresolved: ['Which title?'] }, '7', 'demo', review));
});
test('an ambiguous native creation can be reconciled without creating a second child', async () => {
  const item = { key: '', fingerprint: '', id: '19' };
  let creates = 0;
  const ops: TrackerOperations = {
    async read() {
      return item;
    },
    async create(key, fingerprint) {
      Object.assign(item, { key, fingerprint });
      creates++;
      throw new Error('Response lost');
    },
    async update() {},
  };
  const tracker = new ProviderTaskTracker(':memory:', ops);
  try {
    const adapter = planningAdapter('demo-tracker', tracker);
    await assert.rejects(adapter.apply(actions[0]!, 'one'), /lost/);
    await assert.rejects(adapter.apply(actions[0]!, 'two'), /reconcile/);
    await tracker.reconcile(item.key, item.id);
    assert.equal(await adapter.lookup(actions[0]!, 'two'), 'applied');
    await adapter.apply(actions[0]!, 'two');
    assert.equal(creates, 1);
  } finally {
    tracker.close();
  }
});
test('maps the approved parent and estimate to Jira and Azure native requests', async () => {
  const task = { ...JSON.parse(actions[0]!.argsJson), hours: 4.25, size: 3 };
  const jira = jiraTasks(
    async (method, path, body) => {
      assert.equal(method, 'POST');
      assert.equal(path, '/rest/api/3/issue');
      const fields = (body as { fields: Record<string, unknown> }).fields;
      assert.deepEqual(fields.parent, { key: story.ref.key });
      assert.deepEqual(fields.timetracking, { originalEstimate: '255m' });
      return { id: '14' };
    },
    'DEMO',
    '10002',
    () => story.ref.key,
  );
  assert.equal(await jira.create('key', 'fp', task), '14');
  const ado = adoTasks(
    async (method, path, body, media) => {
      assert.equal(method, 'POST');
      assert.ok(path.includes('$Task'));
      assert.equal(media, 'application/json-patch+json');
      const ops = body as { path: string; value: unknown }[];
      assert.equal(ops.find((op) => op.path === '/fields/Custom.Hours')?.value, 4.25);
      assert.deepEqual(ops.find((op) => op.path === '/relations/-')?.value, {
        rel: 'System.LinkTypes.Hierarchy-Reverse',
        url: 'parent-url',
      });
      return { id: 15 };
    },
    'DEMO',
    () => 'parent-url',
    { identity: 'Custom.Key', fingerprint: 'Custom.Digest', hours: 'Custom.Hours' },
  );
  assert.equal(await ado.create('key', 'fp', task), '15');
});
