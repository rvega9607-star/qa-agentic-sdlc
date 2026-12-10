import { DatabaseSync } from 'node:sqlite';
import { digest } from './policy.ts';
import type { PlannedTask, TaskTracker } from './planning-tasks.ts';

type NativeItem = { id: string; key: string; fingerprint: string };
export interface TrackerOperations {
  read(id: string): Promise<NativeItem>;
  create(key: string, fingerprint: string, task: PlannedTask): Promise<string>;
  update(id: string, key: string, fingerprint: string, task: PlannedTask): Promise<void>;
}
/** One durable registry per tenant and tracker destination. Keep it across worker restarts. */
export class ProviderTaskTracker implements TaskTracker {
  private readonly db: DatabaseSync;
  private readonly ops: TrackerOperations;
  constructor(path: string, operations: TrackerOperations) {
    this.ops = operations;
    this.db = new DatabaseSync(path);
    this.db.exec('CREATE TABLE IF NOT EXISTS task_links (logical_key TEXT PRIMARY KEY, native_id TEXT UNIQUE)');
  }
  private id(key: string) {
    const row = this.db.prepare('SELECT native_id FROM task_links WHERE logical_key=?').get(key);
    if (row && !row.native_id) throw new Error('Uncertain creation: reconcile the provider ID before another write');
    return row ? String(row.native_id) : null;
  }
  async fingerprint(key: string) {
    const id = this.id(key);
    if (!id) return null;
    const item = await this.ops.read(id);
    if (item.id !== id || item.key !== key) throw new Error('Provider task identity mismatch');
    return item.fingerprint;
  }
  async ensure(key: string, task: PlannedTask) {
    const fp = digest(JSON.stringify(task));
    const id = this.id(key);
    if (id) {
      if ((await this.fingerprint(key)) !== fp) await this.ops.update(id, key, fp, task);
      return;
    }
    const reservation = this.db.prepare('INSERT OR IGNORE INTO task_links(logical_key) VALUES (?)').run(key);
    if (!reservation.changes) throw new Error('Task creation is already in progress');
    await this.reconcile(key, await this.ops.create(key, fp, task));
  }
  async reconcile(key: string, id: string) {
    const item = await this.ops.read(id);
    if (item.key !== key || item.id !== id) throw new Error('Reconciliation identity mismatch');
    const update = this.db
      .prepare('UPDATE task_links SET native_id=? WHERE logical_key=? AND native_id IS NULL')
      .run(id, key);
    if (!update.changes && this.id(key) !== id) throw new Error('Unknown provider reservation');
  }
  close() {
    this.db.close();
  }
}

type Payload = Record<string, unknown>;
// The host supplies authenticated requests scoped to a configured HTTPS API root, tenant and project.
export type TrackerRequest = (
  method: 'GET' | 'POST' | 'PUT' | 'PATCH',
  path: string,
  body?: unknown,
  media?: string,
) => Promise<Payload>;
function idOf(value: unknown) {
  if ((typeof value !== 'number' && typeof value !== 'string') || !/^\d+$/.test(String(value)))
    throw new Error('Expected a numeric provider ID');
  return String(value);
}
const marker = 'qa-agentic-planning';
function estimateNote(task: PlannedTask) {
  const { low, likely, high, basis } = task.estimate;
  return [
    task.parent.key + '@' + task.parent.revision,
    'AC ' + task.criteria.join(', '),
    basis,
    'Low / likely / high (hours): ' + [low, likely, high].join(' / '),
    'Size ' + task.size,
    'Reviewed by ' + task.reviewer,
  ].join(' | ');
}
export function jiraTasks(
  request: TrackerRequest,
  project: string,
  subtaskTypeId: string,
  parentKey: (task: PlannedTask) => string,
): TrackerOperations {
  function body(key: string, fingerprint: string, task: PlannedTask, creating: boolean) {
    const fields: Payload = {
      summary: task.name,
      timetracking: { originalEstimate: task.hours * 60 + 'm' },
      description: {
        type: 'doc',
        version: 1,
        content: [{ type: 'paragraph', content: [{ type: 'text', text: estimateNote(task) }] }],
      },
    };
    if (creating)
      Object.assign(fields, {
        project: { key: project },
        parent: { key: parentKey(task) },
        issuetype: { id: subtaskTypeId },
      });
    return { fields, properties: [{ key: marker, value: { key, fingerprint } }] };
  }
  return {
    async read(id) {
      const issue = await request('GET', '/rest/api/3/issue/' + idOf(id) + '?fields=project&properties=' + marker);
      const projectField = (issue.fields as { project?: { key?: string } })?.project;
      const property = (issue.properties as Record<string, { key: string; fingerprint: string }>)?.[marker];
      if (projectField?.key !== project || !property) throw new Error('Unexpected Jira task or project');
      return { id: idOf(issue.id), key: property.key, fingerprint: property.fingerprint };
    },
    async create(key, fp, task) {
      return idOf((await request('POST', '/rest/api/3/issue', body(key, fp, task, true))).id);
    },
    async update(id, key, fp, task) {
      await request('PUT', '/rest/api/3/issue/' + idOf(id), body(key, fp, task, false));
    },
  };
}

export function adoTasks(
  request: TrackerRequest,
  project: string,
  parentUrl: (task: PlannedTask) => string,
  fields: { identity: string; fingerprint: string; hours: string },
): TrackerOperations {
  if (
    Object.values(fields).some((f) => !/^[A-Za-z][A-Za-z0-9_.]*$/.test(f)) ||
    new Set(Object.values(fields)).size !== 3
  )
    throw new Error('Configure three distinct ADO field reference names');
  const root = '/' + encodeURIComponent(project) + '/_apis/wit/workitems/';
  const query = '?api-version=7.1';
  function patch(key: string, fp: string, task: PlannedTask, creating: boolean) {
    const entries: [string, unknown][] = [
      ['/fields/System.Title', task.name],
      ['/fields/' + fields.identity, key],
      ['/fields/' + fields.fingerprint, fp],
      ['/fields/' + fields.hours, task.hours],
      [
        '/fields/System.Description',
        estimateNote(task).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
      ],
    ];
    if (creating) entries.push(['/relations/-', { rel: 'System.LinkTypes.Hierarchy-Reverse', url: parentUrl(task) }]);
    return entries.map(([path, value]) => ({ op: 'add', path, value }));
  }
  return {
    async read(id) {
      const item = await request('GET', root + idOf(id) + query);
      const f = item.fields as Record<string, string>;
      if (!f || f['System.TeamProject'] !== project || !f[fields.identity] || !f[fields.fingerprint])
        throw new Error('Unexpected ADO task or project');
      return { id: idOf(item.id), key: f[fields.identity]!, fingerprint: f[fields.fingerprint]! };
    },
    async create(key, fp, task) {
      const item = await request(
        'POST',
        root + '$Task' + query,
        patch(key, fp, task, true),
        'application/json-patch+json',
      );
      return idOf(item.id);
    },
    async update(id, key, fp, task) {
      await request('PATCH', root + idOf(id) + query, patch(key, fp, task, false), 'application/json-patch+json');
    },
  };
}
