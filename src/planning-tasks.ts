import { DatabaseSync } from 'node:sqlite';
import type { BrokerAction, EffectAdapter } from './broker.ts';
import type { StorySnapshot, SourceRef } from './ports.ts';
import { digest } from './policy.ts';

export const qaTasks = ['QA Manual Testing', 'QA Test Case Creation', 'QA Automation'] as const;
export type TaskName = (typeof qaTasks)[number];
export interface Estimate {
  low: number;
  likely: number;
  high: number;
  basis: string;
}
export interface TaskReview {
  reviewer: string;
  estimates: Record<TaskName, Estimate>;
}
interface TaskRequest {
  parent: SourceRef;
  storyRevision: string;
  sourceHash: string;
  criteria: string[];
  reviewer: string;
  name: TaskName;
  estimate: Estimate;
}
export function sizeTask(name: TaskName, estimate: Estimate) {
  const { low, likely, high, basis } = estimate;
  if (
    ![low, likely, high].every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0) ||
    low > likely ||
    likely > high ||
    (high === 0 && name !== 'QA Automation') ||
    typeof basis !== 'string' ||
    !basis.trim()
  )
    throw new Error('Reviewed three-point estimate and rationale required');
  const hours = Math.round(((low + 4 * likely + high) / 6) * 4) / 4;
  if (!hours && high > 0) throw new Error('Use at least one quarter hour for nonzero work');
  const size = hours === 0 ? 0 : hours <= 1 ? 1 : hours <= 4 ? 2 : hours <= 8 ? 3 : hours <= 16 ? 4 : 5;
  return { hours, size };
}
function checkRequest(item: TaskRequest) {
  const { parent, name } = item;
  if (
    !parent ||
    ![parent.provider, parent.project, parent.key, parent.revision, item.storyRevision, item.reviewer].every(
      (x) => typeof x === 'string' && !!x.trim(),
    ) ||
    !qaTasks.includes(name) ||
    !/^[a-f0-9]{64}$/.test(item.sourceHash) ||
    !Array.isArray(item.criteria) ||
    !item.criteria.length ||
    !item.criteria.every((c) => typeof c === 'string' && !!c.trim()) ||
    new Set(item.criteria).size !== item.criteria.length
  )
    throw new Error('A reviewed source revision and its accepted criteria are required');
  return { ...item, ...sizeTask(name, item.estimate) };
}
export function planningActions(
  story: StorySnapshot,
  storyRevision: string,
  destination: string,
  review: TaskReview,
): BrokerAction[] {
  if (
    !destination.trim() ||
    !story.actors.length ||
    !story.feature.trim() ||
    story.unresolved.length ||
    story.criteria.some((c) => !c.behavior.trim() || !c.oracle.trim())
  )
    throw new Error('Resolve requirements and acceptance criteria before estimating');
  return qaTasks.map((name, index) => {
    const item: TaskRequest = {
      parent: story.ref,
      storyRevision,
      sourceHash: story.contentHash,
      criteria: story.criteria.map((c) => c.id),
      reviewer: review.reviewer,
      name,
      estimate: review.estimates[name],
    };
    checkRequest(item);
    return {
      id: 'qa-planning-' + index,
      kind: 'ordinary',
      tool: 'qa.task.ensure',
      destination,
      argsJson: JSON.stringify(item),
    };
  });
}
export function requiredPlanningActions(actions: readonly BrokerAction[], story: StorySnapshot, revision: string) {
  if (
    story.unresolved.length ||
    !story.criteria.length ||
    story.criteria.some((c) => !c.behavior.trim() || !c.oracle.trim())
  )
    throw new Error('Reviewed acceptance criteria required');
  const tasks = actions.filter((a) => a.tool === 'qa.task.ensure');
  const identities = new Set<string>();
  const names = new Set<TaskName>();
  for (const a of tasks) {
    const item = checkRequest(JSON.parse(a.argsJson));
    if (
      a.kind !== 'ordinary' ||
      a.optional ||
      item.storyRevision !== revision ||
      item.sourceHash !== story.contentHash ||
      item.parent.project !== story.ref.project ||
      item.parent.key !== story.ref.key ||
      item.parent.provider !== story.ref.provider ||
      item.parent.revision !== story.ref.revision ||
      JSON.stringify(item.criteria) !== JSON.stringify(story.criteria.map((c) => c.id))
    )
      throw new Error('QA tasks must be required actions for the approved project and revision');
    identities.add(
      JSON.stringify([
        a.destination,
        item.parent.provider,
        item.parent.key,
        item.parent.revision,
        item.sourceHash,
        item.criteria,
        item.reviewer,
      ]),
    );
    names.add(item.name);
  }
  if (tasks.length !== qaTasks.length || names.size !== qaTasks.length || identities.size !== 1)
    throw new Error('Exactly three reviewed QA tasks for one story are required');
  return tasks;
}

export type PlannedTask = ReturnType<typeof checkRequest>;
export interface TaskTracker {
  // The binding owns one authorized tracker destination. Enforce a unique logical key across concurrent requests.
  ensure(key: string, task: PlannedTask): Promise<void>;
  // Return the last stored request digest, or null for authoritative absence. Throw on ambiguous reads.
  fingerprint(key: string): Promise<string | null>;
}
export function planningAdapter(destination: string, tracker: TaskTracker): EffectAdapter {
  function read(a: Readonly<BrokerAction>) {
    if (a.destination !== destination || a.tool !== 'qa.task.ensure') throw new Error('Tracker destination mismatch');
    const task = checkRequest(JSON.parse(a.argsJson));
    const key = digest(
      JSON.stringify([destination, task.parent.provider, task.parent.project, task.parent.key, task.name]),
    );
    return { task, key, fingerprint: digest(JSON.stringify(task)) };
  }
  return {
    async apply(a) {
      const v = read(a);
      if ((await tracker.fingerprint(v.key)) !== v.fingerprint) await tracker.ensure(v.key, v.task);
      if ((await tracker.fingerprint(v.key)) !== v.fingerprint) throw new Error('Task write needs reconciliation');
    },
    async lookup(a) {
      const v = read(a);
      const stored = await tracker.fingerprint(v.key);
      return stored === v.fingerprint ? 'applied' : stored === null ? 'absent' : 'unknown';
    },
  };
}

/** Durable task tracker for local Spec Kit projects and offline pilots. */
export class LocalTaskTracker implements TaskTracker {
  private readonly db: DatabaseSync;
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS qa_tasks (id TEXT PRIMARY KEY, body TEXT NOT NULL, fingerprint TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS qa_task_history (id TEXT NOT NULL, body TEXT NOT NULL, fingerprint TEXT NOT NULL);
      CREATE TRIGGER IF NOT EXISTS record_qa_revision BEFORE UPDATE ON qa_tasks
        WHEN OLD.fingerprint <> NEW.fingerprint BEGIN
          INSERT INTO qa_task_history VALUES (OLD.id, OLD.body, OLD.fingerprint);
        END;
    `);
  }
  async ensure(key: string, task: PlannedTask) {
    const body = JSON.stringify(task);
    this.db
      .prepare(
        'INSERT INTO qa_tasks VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET body=excluded.body, fingerprint=excluded.fingerprint',
      )
      .run(key, body, digest(body));
  }
  async fingerprint(key: string) {
    const row = this.db.prepare('SELECT fingerprint FROM qa_tasks WHERE id=?').get(key);
    return row ? String(row.fingerprint) : null;
  }
  close() {
    this.db.close();
  }
}
