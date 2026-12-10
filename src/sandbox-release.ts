import type { KeyObject } from 'node:crypto';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { manifestDigest, type BrokerAction, type BrokerManifest, type EffectAdapter } from './broker.ts';
import type { EvidenceJournal } from './evidence.ts';
import { checkDecision, digest, releaseEligible, type ChangeEnvelope } from './policy.ts';

export const sandboxDestination = 'local/synthetic-qa';
export interface SyntheticBuild {
  version: string;
  healthStatus: number;
  welcomeText: string;
}
const baseline: SyntheticBuild = { version: 'baseline', healthStatus: 200, welcomeText: 'Ready' };
const hash = /^[a-f0-9]{64}$/;
export interface SandboxReleaseHost {
  ownerId: string;
  ownerKey: KeyObject;
  project: string;
  repo: string;
  now(): Date;
  // Resolve only the broker's currently active grant from protected state.
  activeGrant(operationKey: string): { envelope: ChangeEnvelope; signature: Buffer; manifest: BrokerManifest };
  currentHead(): string;
  // Resolve the accepted merge epoch and catalog from protected project configuration.
  releaseProof(sha: string, build: string, mergeReceipt: string): ReturnType<EvidenceJournal['verifiedReleaseInputs']>;
}
interface Operation {
  receipt: string;
  candidate_sha: string;
  tool: string;
  fingerprint: string;
  prior_digest: string;
  next_digest: string;
}

function canonicalBuild(b: SyntheticBuild) {
  if (
    !b ||
    typeof b.version !== 'string' ||
    !/^[a-zA-Z0-9_.-]{1,80}$/.test(b.version) ||
    !Number.isInteger(b.healthStatus) ||
    b.healthStatus < 100 ||
    b.healthStatus > 599 ||
    typeof b.welcomeText !== 'string' ||
    b.welcomeText.length > 80
  )
    throw new Error('Invalid synthetic build');
  return JSON.stringify({ version: b.version, healthStatus: b.healthStatus, welcomeText: b.welcomeText });
}
function actionFingerprint(a: Readonly<BrokerAction>) {
  return digest(
    JSON.stringify([a.id, a.tool, a.destination, a.argsJson, a.kind, a.optional ?? false, a.resource ?? null]),
  );
}

/** Synthetic-only adapter. Builds are immutable JSON fixtures; no shell, HTTP or vendor SDK is invoked. */
export class SandboxReleaseAdapter implements EffectAdapter {
  #db: DatabaseSync;
  #host: SandboxReleaseHost;
  constructor(privateDirectory: string, host: SandboxReleaseHost) {
    this.#host = host;
    mkdirSync(privateDirectory, { recursive: true, mode: 0o700 });
    const path = join(privateDirectory, 'sandbox-release.sqlite');
    closeSync(openSync(path, 'a', 0o600));
    this.#db = new DatabaseSync(path);
    this.#db.exec(`
      PRAGMA busy_timeout=5000;
      PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS namespace (id INTEGER PRIMARY KEY CHECK(id=1), project TEXT NOT NULL, repo TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS builds (digest TEXT PRIMARY KEY, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS deployment (id INTEGER PRIMARY KEY CHECK(id=1), digest TEXT NOT NULL, receipt TEXT);
      CREATE TABLE IF NOT EXISTS operations (key TEXT PRIMARY KEY, receipt TEXT UNIQUE NOT NULL, candidate_sha TEXT NOT NULL,
        tool TEXT NOT NULL, fingerprint TEXT NOT NULL, prior_digest TEXT NOT NULL, next_digest TEXT NOT NULL);
    `);
    this.#db.prepare('INSERT OR IGNORE INTO namespace VALUES(1,?,?)').run(host.project, host.repo);
    const namespace = this.#db.prepare('SELECT project,repo FROM namespace WHERE id=1').get()!;
    if (namespace.project !== host.project || namespace.repo !== host.repo) {
      this.#db.close();
      throw new Error('Sandbox release workspace belongs to another project');
    }
    this.#db.prepare('INSERT OR IGNORE INTO deployment VALUES(1,?,NULL)').run(this.stage(baseline));
  }
  close() {
    this.#db.close();
  }
  stage(build: SyntheticBuild): string {
    const body = canonicalBuild(build);
    const key = digest(body);
    this.#db.prepare('INSERT OR IGNORE INTO builds VALUES(?,?)').run(key, body);
    return key;
  }
  deployed() {
    const row = this.#db.prepare('SELECT digest, receipt FROM deployment WHERE id=1').get()!;
    return { buildDigest: String(row.digest), deploymentReceipt: row.receipt === null ? null : String(row.receipt) };
  }
  smoke(buildDigest = this.deployed().buildDigest) {
    const row = this.#db.prepare('SELECT body FROM builds WHERE digest=?').get(buildDigest);
    if (!row || typeof row.body !== 'string' || digest(row.body) !== buildDigest)
      throw new Error('Unknown or damaged build');
    const build: SyntheticBuild = JSON.parse(row.body);
    return {
      buildDigest,
      version: build.version,
      healthy: build.healthStatus === 200 && build.welcomeText === 'Ready',
    };
  }

  async lookup(action: Readonly<BrokerAction>, key: string): Promise<'applied' | 'absent' | 'unknown'> {
    const row = this.#db.prepare('SELECT fingerprint FROM operations WHERE key=?').get(key);
    if (!row) return 'absent';
    return row.fingerprint === actionFingerprint(action) ? 'applied' : 'unknown';
  }
  async apply(action: Readonly<BrokerAction>, key: string) {
    if (
      action.destination !== sandboxDestination ||
      action.kind !== 'ordinary' ||
      action.optional ||
      action.resource !== undefined ||
      !['release.apply', 'release.rollback'].includes(action.tool)
    )
      throw new Error('Synthetic release action required');
    const host = this.#host;
    const { envelope, signature, manifest } = host.activeGrant(key);
    const receipt = checkDecision(envelope, signature, host.ownerKey, host.now());
    const promote = action.tool === 'release.apply';
    const fingerprint = actionFingerprint(action);
    if (
      envelope.project !== host.project ||
      envelope.ownerId !== host.ownerId ||
      envelope.phase !== (promote ? 'deploy' : 'observe') ||
      envelope.scopeSha256 !== manifestDigest(manifest) ||
      key !== digest(JSON.stringify([receipt, action.id])) ||
      manifest.maxEffects !== 1 ||
      manifest.actions.length !== 1 ||
      actionFingerprint(manifest.actions[0]!) !== fingerprint
    ) {
      throw new Error('Owner grant differs from release action');
    }
    const args = JSON.parse(action.argsJson) as { expectedCurrent: string; nextDigest: string; anchorReceipt: string };
    if (
      !args ||
      typeof args !== 'object' ||
      Object.keys(args).sort().join(',') !== 'anchorReceipt,expectedCurrent,nextDigest' ||
      ![args.expectedCurrent, args.nextDigest, args.anchorReceipt].every(
        (v) => typeof v === 'string' && hash.test(v),
      ) ||
      args.expectedCurrent === args.nextDigest ||
      envelope.artifactSha256 !== args.nextDigest
    )
      throw new Error('Invalid release target');

    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const prior = this.#db.prepare('SELECT fingerprint FROM operations WHERE key=?').get(key);
      if (prior) {
        if (prior.fingerprint !== fingerprint) throw new Error('Conflicting release operation');
      } else {
        const current = this.deployed();
        if (args.expectedCurrent !== current.buildDigest) throw new Error('Stale deployed digest');
        if (promote) {
          const proof = host.releaseProof(envelope.candidateSha, args.nextDigest, args.anchorReceipt);
          if (
            host.currentHead() !== envelope.candidateSha ||
            proof.project !== host.project ||
            proof.target.repo !== host.repo ||
            proof.target.sha !== envelope.candidateSha ||
            proof.target.environment !== 'synthetic-qa' ||
            proof.target.buildDigest !== args.nextDigest ||
            !releaseEligible(proof.target, proof.requiredIds, proof.local, proof.ci)
          )
            throw new Error('Verified final candidate required');
        } else {
          const deployed = this.#db
            .prepare('SELECT * FROM operations WHERE receipt=?')
            .get(args.anchorReceipt) as unknown as Operation | undefined;
          if (
            envelope.previousReceipt !== args.anchorReceipt ||
            current.deploymentReceipt !== args.anchorReceipt ||
            !deployed ||
            deployed.tool !== 'release.apply' ||
            deployed.candidate_sha !== envelope.candidateSha ||
            deployed.next_digest !== args.expectedCurrent ||
            deployed.prior_digest !== args.nextDigest
          ) {
            throw new Error('Rollback differs from the original deployment');
          }
        }
        this.#db.prepare('UPDATE deployment SET digest=?,receipt=? WHERE id=1').run(args.nextDigest, receipt);
        if (!this.smoke().healthy) throw new Error('Synthetic deployment smoke failed');
        this.#db
          .prepare('INSERT INTO operations VALUES(?,?,?,?,?,?,?)')
          .run(key, receipt, envelope.candidateSha, action.tool, fingerprint, current.buildDigest, args.nextDigest);
      }
      this.#db.exec('COMMIT');
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
  }
}
