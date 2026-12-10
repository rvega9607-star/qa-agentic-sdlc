import { randomUUID } from 'node:crypto';
import { chmod, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { digest } from './policy.ts';

export interface OwnedFixture {
  readonly namespace: string;
  readonly resourceId: string;
}

// The trusted provider binds these operations to an approved tenant and recipe.
// Retirement must fence an earlier in-flight create for this ID, including after a timeout.
export interface FixtureAdapter {
  createOwned(owned: OwnedFixture): Promise<void>;
  retireOwned(owned: OwnedFixture): Promise<void>;
  isAbsent(owned: OwnedFixture): Promise<boolean>;
}

export interface CaseFixtures {
  seed(resourceId?: string): Promise<string>;
}

export interface CleanupEvidence {
  allocations: number;
  absent: number;
  proofHash: string;
}

function validDigest(value: string) {
  if (!/^[a-f0-9]{64}$/.test(value)) throw new Error('Invalid fixture journal identity');
  return value;
}

// A separate private journal per exploration receipt allows recovery after worker loss.
// Only the broker opens the database. Workers get the scoped seed operation.
export class FixtureLedger {
  private readonly db: DatabaseSync;
  private readonly run: string;

  private constructor(db: DatabaseSync, run: string) {
    this.db = db;
    this.run = run;
  }

  static async open(workspace: string, scopeHash: string, receipt: string, readOnly = false) {
    const run = digest(JSON.stringify([validDigest(scopeHash), validDigest(receipt)]));
    const dir = join(workspace, '.qa-private', 'fixtures');
    const path = join(dir, run + '.sqlite');
    if (readOnly) return new FixtureLedger(new DatabaseSync(path, { readOnly: true }), run);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const db = new DatabaseSync(path);
    try {
      await chmod(path, 0o600);
      db.exec(`PRAGMA busy_timeout=5000;
        PRAGMA synchronous=FULL;
        CREATE TABLE IF NOT EXISTS cases (
          namespace TEXT PRIMARY KEY, requires_seed INTEGER NOT NULL,
          state TEXT NOT NULL CHECK(state IN ('active','closing','closed')));
        CREATE TABLE IF NOT EXISTS leases (
          resource_id TEXT PRIMARY KEY, namespace TEXT NOT NULL, absent INTEGER NOT NULL DEFAULT 0);`);
      return new FixtureLedger(db, run);
    } catch (error) {
      db.close();
      throw error;
    }
  }

  private namespace(caseId: string) {
    if (!caseId.trim()) throw new Error('A fixture case ID is required');
    return digest(JSON.stringify([this.run, caseId]));
  }

  beginCase(
    caseId: string,
    requiresSeed: boolean,
    adapter: FixtureAdapter,
    plannedIds?: readonly string[],
  ): CaseFixtures {
    const namespace = this.namespace(caseId);
    const ids = plannedIds === undefined ? undefined : new Set(plannedIds);
    if (ids && (ids.size !== plannedIds!.length || [...ids].some((id) => !/^[A-Za-z0-9_-]{1,128}$/.test(id)))) {
      throw new Error('Invalid approved resource IDs');
    }
    this.db.prepare("INSERT INTO cases VALUES (?,?,'active')").run(namespace, Number(requiresSeed));
    return Object.freeze({
      seed: async (requestedId?: string) => {
        const selected = requestedId ?? (ids?.size === 1 ? [...ids][0] : undefined);
        if (ids ? !selected || !ids.has(selected) : requestedId !== undefined)
          throw new Error('Resource ID is outside the approved case');
        const resourceId = selected ?? randomUUID();
        // The allocation and active/approved-case check share one atomic statement.
        const inserted = this.db
          .prepare(
            `INSERT INTO leases(resource_id,namespace)
        SELECT ?,namespace FROM cases WHERE namespace=? AND state='active' AND requires_seed=1`,
          )
          .run(resourceId, namespace);
        if (inserted.changes !== 1) throw new Error('Case is closed or fixture seeding is outside scope');
        await adapter.createOwned(Object.freeze({ namespace, resourceId }));
        return resourceId;
      },
    });
  }

  async reconcileCase(caseId: string, adapter: FixtureAdapter): Promise<CleanupEvidence> {
    const namespace = this.namespace(caseId);
    const row = this.db.prepare('SELECT state FROM cases WHERE namespace=?').get(namespace);
    if (!row) throw new Error('Unknown fixture case');
    if (row.state === 'closed') return this.proof(caseId);
    this.db.prepare("UPDATE cases SET state='closing' WHERE namespace=? AND state='active'").run(namespace);
    const rows = this.db
      .prepare('SELECT resource_id FROM leases WHERE namespace=? AND absent=0 ORDER BY rowid DESC')
      .all(namespace);
    // Cleanup is idempotent. Attempt every known allocation, including ambiguous creates.
    for (const row of rows) {
      const owned = Object.freeze({ namespace, resourceId: String(row.resource_id) });
      try {
        await adapter.retireOwned(owned);
        if ((await adapter.isAbsent(owned)) === true) {
          this.db
            .prepare('UPDATE leases SET absent=1 WHERE namespace=? AND resource_id=?')
            .run(namespace, owned.resourceId);
        }
      } catch {
        /* An unverified lease stays open for a scoped cleanup retry. */
      }
    }
    this.db
      .prepare(
        `UPDATE cases SET state='closed' WHERE namespace=?
      AND NOT EXISTS (SELECT 1 FROM leases WHERE namespace=? AND absent=0)`,
      )
      .run(namespace, namespace);
    return this.proof(caseId);
  }

  proof(caseId: string): CleanupEvidence {
    const namespace = this.namespace(caseId);
    const row = this.db.prepare('SELECT state, requires_seed FROM cases WHERE namespace=?').get(namespace);
    if (!row || row.state !== 'closed') throw new Error('Fixture cleanup is unverified');
    const leases = this.db
      .prepare('SELECT resource_id, absent FROM leases WHERE namespace=? ORDER BY resource_id')
      .all(namespace);
    const absent = leases.filter((lease) => lease.absent === 1).length;
    if (absent !== leases.length || Boolean(row.requires_seed) !== leases.length > 0)
      throw new Error('Fixture allocations differ from the approved case');
    return {
      allocations: leases.length,
      absent,
      proofHash: digest(JSON.stringify([1, namespace, leases.map((lease) => lease.resource_id)])),
    };
  }

  close() {
    this.db.close();
  }
}
