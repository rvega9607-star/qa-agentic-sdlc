import { randomUUID, verify, type KeyObject } from 'node:crypto';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  cleanRun,
  digest,
  runTargetFields,
  validRunEvidence,
  validRunTarget,
  validSelection,
  type Evidence,
  type RunTarget,
} from './policy.ts';

type Lane = Evidence['lane'];
export interface RunTicket {
  id: string;
  project: string;
  target: RunTarget;
  lane: Lane;
  runId: string;
  attempt: number;
  startedAt: number;
  mergeReceipt?: string;
}
export interface EvidenceTrust {
  local: KeyObject;
  ci: KeyObject;
  owner: KeyObject;
  maxAgeMs: number;
}
interface RunRow {
  ticket: string;
  registered: number;
  evidence: string | null;
  report: string | null;
  signature: Uint8Array | null;
  cleared: number | null;
  reason: string | null;
  decision: Uint8Array | null;
}

function targetValues(target: RunTarget) {
  return runTargetFields.map((field) => target[field]);
}
function scope(project: string, target: RunTarget) {
  if (typeof project !== 'string' || !project.trim() || !validRunTarget(target))
    throw new Error('Invalid release target');
  return digest(JSON.stringify([project, targetValues(target)]));
}
function ticketValues(t: RunTicket) {
  return [t.id, t.project, targetValues(t.target), t.lane, t.runId, t.attempt, t.startedAt, t.mergeReceipt ?? null];
}

// The signer computes these bytes using its independently obtained execution results
// and the SHA-256 of its original report, then signs with its own Ed25519 private key.
export function evidenceBytes(ticket: RunTicket, evidence: Evidence, reportDigest: string) {
  if (
    !validRunEvidence(evidence) ||
    evidence.lane !== ticket.lane ||
    !runTargetFields.every((f) => evidence.target[f] === ticket.target[f]) ||
    !/^[a-f0-9]{64}$/.test(reportDigest)
  )
    throw new Error('Invalid signed run evidence');
  return Buffer.from(
    JSON.stringify([
      'qa/run-evidence/v1',
      ticketValues(ticket),
      evidence.complete,
      evidence.qualityPassed,
      evidence.cleanupPassed,
      evidence.reportPassed,
      evidence.results.map((r) => [r.id, r.status, r.attempts]),
      reportDigest,
    ]),
  );
}

// A disposition applies only to one specific signed failure. It is never itself passing evidence.
export function infrastructureDispositionBytes(ticket: RunTicket, signedEvidenceDigest: string, reason: string) {
  if (typeof reason !== 'string' || !reason.trim() || !/^[a-f0-9]{64}$/.test(signedEvidenceDigest)) {
    throw new Error('A reason and evidence digest are required');
  }
  return Buffer.from(
    JSON.stringify(['qa/infrastructure-disposition/v1', ticketValues(ticket), signedEvidenceDigest, reason]),
  );
}

export class EvidenceJournal {
  #db: DatabaseSync;
  #trust: EvidenceTrust;
  #clock: () => number;

  constructor(privateDirectory: string, trust: EvidenceTrust, clock: () => number = Date.now) {
    const keys = [trust.local, trust.ci, trust.owner];
    if (
      !Number.isSafeInteger(trust.maxAgeMs) ||
      trust.maxAgeMs <= 0 ||
      keys.some((key) => key.type !== 'public' || key.asymmetricKeyType !== 'ed25519') ||
      new Set(keys.map((key) => key.export({ type: 'spki', format: 'der' }).toString('hex'))).size !== 3
    ) {
      throw new Error('Provide independent local, CI and owner trust keys and an evidence lifetime');
    }
    this.#trust = { ...trust };
    this.#clock = clock;
    mkdirSync(privateDirectory, { recursive: true, mode: 0o700 });
    const path = join(privateDirectory, 'run-evidence.sqlite');
    closeSync(openSync(path, 'a', 0o600));
    this.#db = new DatabaseSync(path);
    this.#db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS event_order (id INTEGER PRIMARY KEY AUTOINCREMENT);
      CREATE TABLE IF NOT EXISTS merged_candidates (
        receipt TEXT PRIMARY KEY, stream TEXT NOT NULL, project TEXT NOT NULL, repo TEXT NOT NULL, sha TEXT NOT NULL,
        boundary INTEGER NOT NULL UNIQUE, UNIQUE (project, repo, stream)
      );
      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY, project TEXT NOT NULL, repo TEXT NOT NULL, scope TEXT NOT NULL, lane TEXT NOT NULL,
        run_id TEXT NOT NULL, attempt INTEGER NOT NULL, registered INTEGER UNIQUE NOT NULL,
        ticket TEXT NOT NULL, selection TEXT NOT NULL, evidence TEXT, report TEXT, signature BLOB,
        cleared INTEGER, reason TEXT, decision BLOB,
        UNIQUE (project, repo, lane, run_id, attempt)
      );
      CREATE INDEX IF NOT EXISTS release_scope ON runs(scope, registered);
    `);
  }

  close() {
    this.#db.close();
  }

  #transaction<T>(mode: 'IMMEDIATE' | 'DEFERRED', work: () => T): T {
    this.#db.exec('BEGIN ' + mode);
    try {
      const result = work();
      this.#db.exec('COMMIT');
      return result;
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
  }
  #next() {
    return Number(this.#db.prepare('INSERT INTO event_order DEFAULT VALUES').run().lastInsertRowid);
  }

  // Only the protected host calls this with a completed merge resolved from the broker ledger.
  anchorMerge(stream: string, project: string, repo: string, sha: string, receipt: string) {
    if (
      ![stream, project, repo].every((v) => typeof v === 'string' && v.trim()) ||
      !/^[a-f0-9]{40}([a-f0-9]{24})?$/.test(sha) ||
      !/^[a-f0-9]{64}$/.test(receipt)
    )
      throw new Error('Invalid merge anchor');
    this.#transaction('IMMEDIATE', () => {
      const old = this.#db
        .prepare('SELECT * FROM merged_candidates WHERE receipt=? OR (stream=? AND project=? AND repo=?)')
        .get(receipt, stream, project, repo);
      if (old) {
        if (
          old.receipt !== receipt ||
          old.stream !== stream ||
          old.project !== project ||
          old.repo !== repo ||
          old.sha !== sha
        ) {
          throw new Error('Conflicting final verification epoch');
        }
        return;
      }
      this.#db
        .prepare('INSERT INTO merged_candidates VALUES (?,?,?,?,?,?)')
        .run(receipt, stream, project, repo, sha, this.#next());
    });
  }

  #boundary(project: string, target: RunTarget, mergeReceipt?: string) {
    if (mergeReceipt === undefined) return 0;
    const anchor = this.#db
      .prepare('SELECT boundary FROM merged_candidates WHERE receipt=? AND project=? AND repo=? AND sha=?')
      .get(mergeReceipt, project, target.repo, target.sha);
    if (!anchor) throw new Error('Unknown final verification epoch');
    return Number(anchor.boundary);
  }

  // The protected scheduler records all runs before providing a one-use ticket to its worker.
  registerRun(
    project: string,
    target: RunTarget,
    requiredIds: string[],
    lane: Lane,
    runId: string,
    attempt: number,
    mergeReceipt?: string,
  ): RunTicket {
    const targetScope = scope(project, target);
    if (
      !validSelection(target, requiredIds) ||
      !['local', 'ci'].includes(lane) ||
      typeof runId !== 'string' ||
      !/^[A-Za-z0-9._-]{1,128}$/.test(runId) ||
      !Number.isSafeInteger(attempt) ||
      attempt < 1
    ) {
      throw new Error('Invalid run registration');
    }
    return this.#transaction('IMMEDIATE', () => {
      this.#boundary(project, target, mergeReceipt);
      const previous = this.#db
        .prepare(
          'SELECT scope, attempt FROM runs WHERE project=? AND repo=? AND lane=? AND run_id=? ORDER BY attempt DESC LIMIT 1',
        )
        .get(project, target.repo, lane, runId);
      if (attempt !== Number(previous?.attempt ?? 0) + 1 || (previous && previous.scope !== targetScope)) {
        throw new Error('Run attempt is duplicated, missing its predecessor, or belongs to another target');
      }
      const startedAt = this.#clock();
      if (!Number.isSafeInteger(startedAt)) throw new Error('Invalid journal clock');
      const ticket = {
        id: randomUUID(),
        project,
        target: structuredClone(target),
        lane,
        runId,
        attempt,
        startedAt,
        ...(mergeReceipt !== undefined ? { mergeReceipt } : {}),
      };
      this.#db
        .prepare(
          'INSERT INTO runs (id,project,repo,scope,lane,run_id,attempt,registered,ticket,selection) VALUES (?,?,?,?,?,?,?,?,?,?)',
        )
        .run(
          ticket.id,
          project,
          target.repo,
          targetScope,
          lane,
          runId,
          attempt,
          this.#next(),
          JSON.stringify(ticket),
          JSON.stringify([...requiredIds].sort()),
        );
      return ticket;
    });
  }

  #get(ticket: RunTicket) {
    const row = this.#db
      .prepare('SELECT ticket,selection,evidence,report,signature,cleared,reason,decision FROM runs WHERE id=?')
      .get(ticket.id);
    if (!row || JSON.stringify(ticketValues(JSON.parse(String(row.ticket)))) !== JSON.stringify(ticketValues(ticket))) {
      throw new Error('Unregistered run ticket');
    }
    return row;
  }

  recordRun(ticket: RunTicket, evidence: Evidence, originalReport: Uint8Array, signature: Uint8Array): string {
    if (!(originalReport instanceof Uint8Array) || !originalReport.byteLength)
      throw new Error('Report bytes are required');
    const report = digest(originalReport);
    const bytes = evidenceBytes(ticket, evidence, report);
    if (!verify(null, bytes, this.#trust[ticket.lane], signature)) throw new Error('Untrusted run signature');
    return this.#transaction('IMMEDIATE', () => {
      const row = this.#get(ticket);
      if (row.signature !== null) {
        if (!Buffer.from(row.signature as Uint8Array).equals(signature))
          throw new Error('Conflicting evidence for a completed run');
      } else {
        this.#db
          .prepare('UPDATE runs SET evidence=?,report=?,signature=? WHERE id=?')
          .run(JSON.stringify(evidence), report, signature, ticket.id);
      }
      return digest(bytes);
    });
  }

  acceptInfrastructureDisposition(ticket: RunTicket, reason: string, signature: Uint8Array) {
    this.#transaction('IMMEDIATE', () => {
      const row = this.#get(ticket);
      if (typeof row.evidence !== 'string') throw new Error('A finished unsuccessful run is required');
      const evidence = JSON.parse(row.evidence) as Evidence;
      if (cleanRun(ticket.target, JSON.parse(String(row.selection)), evidence))
        throw new Error('A clean run needs no disposition');
      const attestation = evidenceBytes(ticket, evidence, String(row.report));
      if (
        !verify(null, attestation, this.#trust[ticket.lane], row.signature as Uint8Array) ||
        !verify(null, infrastructureDispositionBytes(ticket, digest(attestation), reason), this.#trust.owner, signature)
      ) {
        throw new Error('Owner signature over the failed evidence is required');
      }
      if (row.cleared !== null) {
        if (!Buffer.from(row.decision as Uint8Array).equals(signature))
          throw new Error('Conflicting infrastructure disposition');
        return;
      }
      this.#db
        .prepare('UPDATE runs SET cleared=?,reason=?,decision=? WHERE id=?')
        .run(this.#next(), reason, signature, ticket.id);
    });
  }

  verifiedReleaseInputs(project: string, target: RunTarget, requiredIds: string[], mergeReceipt?: string) {
    const key = scope(project, target);
    if (!validSelection(target, requiredIds)) throw new Error('Unapproved selection');
    return this.#transaction('DEFERRED', () => {
      const rows = this.#db
        .prepare('SELECT * FROM runs WHERE scope=? ORDER BY registered')
        .all(key) as unknown as RunRow[];
      const lastDisposition = rows.reduce(
        (max, row) => Math.max(max, row.cleared ?? 0),
        this.#boundary(project, target, mergeReceipt),
      );
      const latest: Partial<Record<Lane, Evidence>> = {};
      const now = this.#clock();
      if (!Number.isSafeInteger(now)) throw new Error('Invalid journal clock');
      for (const row of rows) {
        if (!row.evidence || !row.signature || !row.report) throw new Error('Run still pending reconciliation');
        const ticket: RunTicket = JSON.parse(row.ticket);
        const evidence: Evidence = JSON.parse(row.evidence);
        const attestation = evidenceBytes(ticket, evidence, row.report);
        if (
          scope(ticket.project, ticket.target) !== key ||
          !verify(null, attestation, this.#trust[ticket.lane], row.signature)
        ) {
          throw new Error('Untrusted journal record');
        }
        if (!cleanRun(target, requiredIds, evidence)) {
          if (
            !row.cleared ||
            !row.reason ||
            !row.decision ||
            !verify(
              null,
              infrastructureDispositionBytes(ticket, digest(attestation), row.reason),
              this.#trust.owner,
              row.decision,
            )
          ) {
            throw new Error('Unresolved unsuccessful run');
          }
          continue;
        }
        if (
          ticket.mergeReceipt === mergeReceipt &&
          row.registered > lastDisposition &&
          now >= ticket.startedAt &&
          now - ticket.startedAt < this.#trust.maxAgeMs
        ) {
          latest[ticket.lane] = evidence;
        }
      }
      if (!latest.local || !latest.ci) throw new Error('Fresh local and CI evidence required');
      return {
        project,
        target: structuredClone(target),
        requiredIds: [...requiredIds],
        local: latest.local,
        ci: latest.ci,
      };
    });
  }

  history(project: string, target: RunTarget) {
    return this.#db
      .prepare(
        'SELECT lane,run_id,attempt,registered,report,cleared,reason FROM runs WHERE scope=? ORDER BY registered',
      )
      .all(scope(project, target));
  }
}
