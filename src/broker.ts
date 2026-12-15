import { DatabaseSync } from 'node:sqlite';
import { createPublicKey, type KeyObject } from 'node:crypto';
import { approvalBytes, checkDecision, digest, type ChangeEnvelope } from './policy.ts';
import { nextPhase, type Next, type PhaseOutcome, type ReceiptStore } from './orchestrator.ts';
import type { ManualReference } from './manual-memory.ts';
import { phaseIncident, type LearningIncident } from './learning.ts';
import {
  teamApprovalBytes,
  teamApprovalRequirements,
  teamPolicyDigest,
  verifyTeamApprovals,
  type TeamContext,
  type TeamPolicy,
} from './team-governance.ts';

/** Constructed by the trusted host. A destination names a tenant and exact resource namespace. */
export interface BrokerAction {
  id: string;
  tool: string;
  destination: string;
  argsJson: string;
  kind: 'ordinary' | 'seed' | 'cleanup';
  resource?: string;
  optional?: boolean;
}
export interface BrokerManifest {
  stream: string;
  maxEffects: number;
  cleanupUntil: string;
  actions: BrokerAction[];
  casePlanHash?: string;
  reviewReceipt?: string;
  featureScopeHash?: string;
}
export interface EffectAdapter {
  apply(action: Readonly<BrokerAction>, idempotencyKey: string, ownershipKey?: string): Promise<void>;
  /** Query the provider without issuing the original effect again. */
  lookup(
    action: Readonly<BrokerAction>,
    idempotencyKey: string,
    ownershipKey?: string,
  ): Promise<'applied' | 'unknown' | 'absent'>;
}
type HumanProof = { signerId: string; signature: Buffer };
type StoredProof = { signerId: string; signature: string };
/** All methods run inside the protected scheduler. Workers never supply a roster, classification, or vote. */
export interface BrokerTeamHost {
  readonly tenant: string;
  readonly project: string;
  readonly profile: TeamPolicy['profile'];
  /** Return the current protected policy and an independently provisioned digest. */
  authority(): { policy: TeamPolicy; pinnedPolicyDigest: string; generation: number };
  subject(
    envelope: Readonly<ChangeEnvelope>,
    manifest: Readonly<BrokerManifest>,
  ): { storyId: string; requesterId: string; environment: string };
  classify(
    envelope: Readonly<ChangeEnvelope>,
    action: Readonly<BrokerAction>,
  ): {
    tenant: string;
    project: string;
    environment: string;
    capabilities: readonly string[];
    productionEffect: boolean;
  };
  /** Return current, authenticated, unwithdrawn approvals for the exact displayed bytes. */
  approvals(payloadDigest: string): readonly HumanProof[];
  /** An Ed25519 service attestation for the existing dispatcher, never an organizational vote. */
  attest(approval: Buffer): Buffer;
}
export interface BrokerHost {
  ownerId: string;
  ownerKey: KeyObject;
  adapters: ReadonlyMap<string, EffectAdapter>;
  /** Consult protected project, role, destination and provider grants for this invocation. */
  permits(envelope: ChangeEnvelope, action: Readonly<BrokerAction>): boolean;
  /** Independently confirm that this tenant-scoped cleanup adapter still has its bounded recovery grant. */
  permitsOwnedCleanup?(envelope: ChangeEnvelope, action: Readonly<BrokerAction>): boolean;
  team?: BrokerTeamHost;
  /** Trusted, read-only provider lookup for the original merge operation and current protected head. */
  confirmMerge?(
    envelope: Readonly<ChangeEnvelope>,
    action: Readonly<BrokerAction>,
    receipt: string,
    operationKey: string,
  ): Promise<{ receipt: string; operationKey: string; parentCandidate: string; mergedSha: string; branchHead: string }>;
  now?: () => Date;
}

// Include the protected team approval payload in the same fingerprint as the headless controller.
export function packetDigest(envelope: ChangeEnvelope, teamPayload?: string) {
  return digest(digest(approvalBytes(envelope)) + '/' + (teamPayload ?? 'solo'));
}

export function manifestDigest(m: BrokerManifest): string {
  const fields = [
    1,
    m.stream,
    m.maxEffects,
    m.cleanupUntil,
    m.actions.map((a) => [a.id, a.tool, a.destination, a.argsJson, a.kind, a.resource ?? null, a.optional ?? false]),
  ];
  if (m.featureScopeHash !== undefined)
    return digest(JSON.stringify([3, fields, m.casePlanHash ?? null, m.reviewReceipt ?? null, m.featureScopeHash]));
  if (m.casePlanHash !== undefined || m.reviewReceipt !== undefined)
    return digest(JSON.stringify([2, fields, m.casePlanHash ?? null, m.reviewReceipt ?? null]));
  return digest(JSON.stringify(fields));
}
function validateManifest(m: BrokerManifest, e: ChangeEnvelope) {
  if (
    (m.featureScopeHash !== undefined &&
      (e.phase !== 'explore' ||
        typeof m.featureScopeHash !== 'string' ||
        !/^[a-f0-9]{64}$/.test(m.featureScopeHash))) ||
    !m.stream.trim() ||
    !Number.isSafeInteger(m.maxEffects) ||
    m.maxEffects < 0 ||
    !Number.isFinite(Date.parse(m.cleanupUntil)) ||
    Date.parse(m.cleanupUntil) < Date.parse(e.expiresAt) ||
    !Array.isArray(m.actions) ||
    new Set(m.actions.map((a) => a.id)).size !== m.actions.length
  )
    throw new Error('Invalid action manifest');
  const seeds = new Set<string>();
  const cleanups = new Set<string>();
  for (const a of m.actions) {
    if (
      Object.keys(a).some(
        (k) => !['id', 'tool', 'destination', 'argsJson', 'kind', 'resource', 'optional'].includes(k),
      ) ||
      !/^[A-Za-z0-9_.-]{1,128}$/.test(a.id) ||
      !a.tool.trim() ||
      !a.destination.trim() ||
      !['ordinary', 'seed', 'cleanup'].includes(a.kind) ||
      typeof a.argsJson !== 'string' ||
      (a.optional !== undefined && typeof a.optional !== 'boolean')
    )
      throw new Error('Invalid action');
    const args = JSON.parse(a.argsJson);
    if (a.tool === 'feature.read') {
      if (a.kind !== 'ordinary' || !m.featureScopeHash)
        throw new Error('Feature read requires an enrolled exploration');
      if (
        !args ||
        Object.keys(args).length !== 3 ||
        !['receipt', 'indexHash'].every((k) => typeof args[k] === 'string' && /^[a-f0-9]{64}$/.test(args[k])) ||
        typeof args.caseId !== 'string' ||
        !args.caseId.trim()
      )
        throw new Error('Invalid feature read');
    }
    if (a.kind === 'ordinary') {
      if (a.resource !== undefined) throw new Error('Unexpected owned resource');
    } else {
      if (!a.resource?.trim()) throw new Error('Expected a preallocated resource');
      const key = JSON.stringify([a.destination, a.resource]);
      const set = a.kind === 'seed' ? seeds : cleanups;
      if (set.has(key)) throw new Error('Duplicate resource operation');
      set.add(key);
    }
  }
  if (seeds.size !== cleanups.size || [...seeds].some((key) => !cleanups.has(key)))
    throw new Error('Each seed needs scoped cleanup');
  if (m.actions.filter((a) => a.kind !== 'cleanup' && !a.optional).length > m.maxEffects)
    throw new Error('Required actions exceed budget');
}
type Run = {
  receipt: string;
  stream: string;
  envelope: string;
  state: string;
  outcome: PhaseOutcome | null;
  revoked: number;
  manifest: string;
};
type Effect = { state: 'pending' | 'applied' | 'absent' };
interface CompletionDetails {
  incident?: LearningIncident;
  nextCandidateSha?: string;
  reviewVerdictSha256?: string;
}

export class LocalApprovalBroker implements ReceiptStore {
  private readonly db: DatabaseSync;
  private readonly host: BrokerHost;
  private readonly team: Readonly<BrokerTeamHost> | undefined;
  private readonly signer: { id: string; key: KeyObject };

  constructor(databasePath: string, host: BrokerHost) {
    this.host = host;
    this.signer = { id: host.ownerId, key: host.ownerKey };
    const t = host.team;
    this.team = t
      ? Object.freeze({
          tenant: t.tenant,
          project: t.project,
          profile: t.profile,
          authority: t.authority.bind(t),
          subject: t.subject.bind(t),
          classify: t.classify.bind(t),
          approvals: t.approvals.bind(t),
          attest: t.attest.bind(t),
        })
      : undefined;
    this.db = new DatabaseSync(databasePath);
    this.db.exec(`
      PRAGMA busy_timeout=5000;
      PRAGMA foreign_keys=ON;
      PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS streams (id TEXT PRIMARY KEY, project TEXT NOT NULL,
        parent TEXT NOT NULL, phase TEXT NOT NULL, active TEXT, final_sha TEXT);
      CREATE TABLE IF NOT EXISTS runs (receipt TEXT PRIMARY KEY, nonce TEXT UNIQUE NOT NULL,
        stream TEXT NOT NULL REFERENCES streams(id), envelope TEXT NOT NULL, manifest TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'staged', revoked INTEGER NOT NULL DEFAULT 0, outcome TEXT, manual TEXT);
      CREATE TABLE IF NOT EXISTS effects (receipt TEXT NOT NULL REFERENCES runs(receipt), id TEXT NOT NULL,
        state TEXT NOT NULL, PRIMARY KEY(receipt,id));
      CREATE TABLE IF NOT EXISTS incidents (receipt TEXT PRIMARY KEY REFERENCES runs(receipt), payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS case_plans (stream TEXT PRIMARY KEY REFERENCES streams(id), receipt TEXT NOT NULL REFERENCES runs(receipt));
      CREATE TABLE IF NOT EXISTS reviews (stream TEXT PRIMARY KEY REFERENCES streams(id), receipt TEXT NOT NULL REFERENCES runs(receipt),
        case_receipt TEXT NOT NULL REFERENCES runs(receipt));
      CREATE TABLE IF NOT EXISTS review_verdicts (receipt TEXT PRIMARY KEY REFERENCES runs(receipt), digest TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS merges (stream TEXT PRIMARY KEY REFERENCES streams(id), receipt TEXT NOT NULL REFERENCES runs(receipt), merged_sha TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS deployment_identity (singleton INTEGER PRIMARY KEY CHECK(singleton=1), identity TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS team_decisions (receipt TEXT PRIMARY KEY REFERENCES runs(receipt), policy TEXT NOT NULL,
        payload TEXT NOT NULL, decision TEXT NOT NULL, proofs TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS team_streams (stream TEXT PRIMARY KEY REFERENCES streams(id), story TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS team_authorities (generation INTEGER PRIMARY KEY, digest TEXT NOT NULL UNIQUE);
    `);
    try {
      this.atomic(() => {
        const t = this.team;
        if (
          t &&
          (![t.tenant, t.project].every((id) => typeof id === 'string' && !!id.trim()) ||
            !['small', 'medium', 'corporate'].includes(t.profile))
        ) {
          throw new Error('Invalid team deployment identity');
        }
        const identity = JSON.stringify(
          t
            ? [
                'team',
                t.tenant,
                t.project,
                t.profile,
                host.ownerId,
                digest(host.ownerKey.export({ type: 'spki', format: 'der' })),
              ]
            : ['solo'],
        );
        const pinned = this.db.prepare('SELECT identity FROM deployment_identity WHERE singleton=1').get();
        if (pinned && pinned.identity !== identity) throw new Error('Broker deployment identity mismatch');
        if (!pinned) {
          if (t && this.db.prepare('SELECT 1 FROM streams LIMIT 1').get())
            throw new Error('Use a fresh team database for an existing solo deployment');
          this.db.prepare('INSERT INTO deployment_identity VALUES(1,?)').run(identity);
        }
      });
    } catch (error) {
      this.db.close();
      throw error;
    }
  }
  close() {
    this.db.close();
  }
  private now() {
    return this.host.now?.() ?? new Date();
  }
  private atomic<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  private run(receipt: string): Run {
    const row = this.db.prepare('SELECT * FROM runs WHERE receipt=?').get(receipt);
    if (!row) throw new Error('Unknown receipt');
    return row as unknown as Run;
  }
  private effect(receipt: string, id: string): Effect | undefined {
    return this.db.prepare('SELECT state FROM effects WHERE receipt=? AND id=?').get(receipt, id) as Effect | undefined;
  }
  casePlanAnchor(stream: string) {
    const row = this.db
      .prepare('SELECT r.receipt,r.envelope FROM case_plans p JOIN runs r ON r.receipt=p.receipt WHERE p.stream=?')
      .get(stream);
    if (!row) throw new Error('Accepted case plan required');
    const e: ChangeEnvelope = JSON.parse(String(row.envelope));
    return {
      receipt: String(row.receipt),
      project: e.project,
      storyRevision: e.storyRevision,
      casePlanHash: e.artifactSha256,
    };
  }
  reviewAnchor(stream: string) {
    const row = this.db
      .prepare(
        'SELECT r.receipt,r.envelope,d.digest FROM reviews v JOIN runs r ON r.receipt=v.receipt JOIN review_verdicts d ON d.receipt=r.receipt JOIN case_plans p ON p.stream=v.stream AND p.receipt=v.case_receipt WHERE v.stream=?',
      )
      .get(stream);
    if (!row) throw new Error('Current independent review required');
    const e: ChangeEnvelope = JSON.parse(String(row.envelope));
    return {
      receipt: String(row.receipt),
      project: e.project,
      storyRevision: e.storyRevision,
      candidateSha: e.candidateSha,
      casePlanHash: this.casePlanAnchor(stream).casePlanHash,
      reviewArtifactHash: e.artifactSha256,
      reviewVerdictSha256: String(row.digest),
    };
  }
  mergeAnchor(stream: string) {
    const row = this.db
      .prepare(
        'SELECT m.receipt,m.merged_sha,r.envelope FROM merges m JOIN runs r ON r.receipt=m.receipt WHERE m.stream=?',
      )
      .get(stream);
    if (!row) throw new Error('Accepted merge required');
    const e: ChangeEnvelope = JSON.parse(String(row.envelope));
    return {
      receipt: String(row.receipt),
      project: e.project,
      parentCandidate: e.candidateSha,
      mergedSha: String(row.merged_sha),
    };
  }
  private checkReviewChain(envelope: ChangeEnvelope, manifest: BrokerManifest) {
    if (envelope.phase === 'review') {
      const plan = this.casePlanAnchor(manifest.stream);
      if (
        plan.project !== envelope.project ||
        plan.storyRevision !== envelope.storyRevision ||
        plan.casePlanHash !== manifest.casePlanHash
      )
        throw new Error('Review must bind the accepted case plan');
    } else if (['pull-request', 'local', 'ci', 'health', 'merge'].includes(envelope.phase)) {
      const reviewed = this.reviewAnchor(manifest.stream);
      if (
        reviewed.project !== envelope.project ||
        reviewed.candidateSha !== envelope.candidateSha ||
        reviewed.storyRevision !== envelope.storyRevision ||
        reviewed.casePlanHash !== manifest.casePlanHash ||
        reviewed.receipt !== manifest.reviewReceipt
      )
        throw new Error('Reviewed candidate, story, case plan or receipt changed');
    }
  }
  private authority() {
    const t = this.team!;
    const snapshot = t.authority();
    const { policy, pinnedPolicyDigest, generation } = snapshot;
    if (
      !Number.isSafeInteger(generation) ||
      generation < 1 ||
      policy.tenant !== t.tenant ||
      policy.project !== t.project ||
      policy.profile !== t.profile ||
      teamPolicyDigest(policy) !== pinnedPolicyDigest
    )
      throw new Error('Team policy or tenant binding changed');
    const head = this.db
      .prepare('SELECT generation,digest FROM team_authorities ORDER BY generation DESC LIMIT 1')
      .get();
    if (
      head &&
      (generation < Number(head.generation) || (generation === head.generation && pinnedPolicyDigest !== head.digest))
    ) {
      throw new Error('Stale team policy generation');
    }
    return snapshot;
  }
  private refreshTeamAuthority() {
    if (!this.team) return;
    this.atomic(() => {
      const { generation, pinnedPolicyDigest } = this.authority();
      if (!this.db.prepare('SELECT 1 FROM team_authorities WHERE generation=?').get(generation)) {
        this.db.prepare('INSERT INTO team_authorities VALUES(?,?)').run(generation, pinnedPolicyDigest);
      }
    });
  }
  private teamRequest(envelope: ChangeEnvelope, manifest: BrokerManifest) {
    const t = this.team;
    if (!t || envelope.project !== t.project || envelope.ownerId !== this.signer.id)
      throw new Error('Wrong team deployment or service identity');
    const { policy, pinnedPolicyDigest } = this.authority();
    if (
      policy.humans.some(
        (person) =>
          createPublicKey(person.publicKeyPem).equals(this.signer.key) ||
          person.id.toLowerCase() === this.signer.id.toLowerCase(),
      )
    )
      throw new Error('Service attestation must be independent of all human signers');
    const subject = t.subject(envelope, manifest);
    const capabilities = new Set<string>();
    let productionEffect = false;
    for (const action of manifest.actions) {
      const effect = t.classify(envelope, action);
      if (
        effect.tenant !== t.tenant ||
        effect.project !== t.project ||
        effect.environment !== subject.environment ||
        !Array.isArray(effect.capabilities) ||
        !effect.capabilities.length ||
        typeof effect.productionEffect !== 'boolean'
      ) {
        throw new Error('Action outside approved tenant, project or environment');
      }
      capabilities.add(action.tool);
      for (const capability of effect.capabilities) capabilities.add(capability);
      productionEffect ||= effect.productionEffect;
    }
    const context: TeamContext = {
      envelope,
      tenant: t.tenant,
      storyId: subject.storyId,
      requesterId: subject.requesterId,
      environment: subject.environment,
      capabilities: [...capabilities].sort(),
      productionEffect,
    };
    const bytes = teamApprovalBytes(policy, context);
    return { context, policy, bytes, payload: digest(bytes), pinnedPolicyDigest };
  }

  /** Human-facing signing packet built from protected deployment, directory and destination data. */
  teamApprovalRequest(envelope: ChangeEnvelope, manifest: BrokerManifest) {
    if (!this.team) return undefined;
    validateManifest(manifest, envelope);
    if (manifestDigest(manifest) !== envelope.scopeSha256) throw new Error('Unapproved manifest');
    const { context, policy, bytes, payload, pinnedPolicyDigest } = this.teamRequest(envelope, manifest);
    return {
      tenant: context.tenant,
      project: envelope.project,
      profile: policy.profile,
      storyId: context.storyId,
      requesterId: context.requesterId,
      environment: context.environment,
      capabilities: context.capabilities,
      productionEffect: context.productionEffect,
      requirements: teamApprovalRequirements(policy, context),
      policyDigest: pinnedPolicyDigest,
      payloadDigest: payload,
      signingBytes: bytes.toString('base64'),
    };
  }

  /** Recheck persisted votes against the current directory, destination classification and withdrawal state. */
  assertTeamAuthorization(receipt: string) {
    if (!this.team) return;
    const run = this.run(receipt);
    const established = this.db.prepare('SELECT * FROM team_decisions WHERE receipt=?').get(receipt);
    if (!established || run.revoked) throw new Error('Team decision unavailable or revoked');
    const req = this.teamRequest(JSON.parse(run.envelope), JSON.parse(run.manifest));
    if (established.policy !== req.pinnedPolicyDigest || established.payload !== req.payload)
      throw new Error('Team decision changed');
    const approved = this.team.approvals(req.payload);
    const proofs = (JSON.parse(String(established.proofs)) as StoredProof[]).map((p) => ({
      signerId: p.signerId,
      signature: Buffer.from(p.signature, 'base64'),
    }));
    if (
      proofs.some(
        (p) =>
          !approved.some(
            (v) => v.signerId === p.signerId && Buffer.isBuffer(v.signature) && v.signature.equals(p.signature),
          ),
      )
    ) {
      throw new Error('Human approval withdrawn');
    }
    verifyTeamApprovals(req.policy, req.pinnedPolicyDigest, req.context, proofs, this.now());
  }

  /** Admin-only human decision, stored in the same transaction as the execution receipt. */
  teamDecision(receipt: string) {
    const row = this.db.prepare('SELECT decision FROM team_decisions WHERE receipt=?').get(receipt);
    if (!row) throw new Error('No recorded team decision');
    return JSON.parse(String(row.decision)) as ReturnType<typeof verifyTeamApprovals>;
  }

  /** Legacy solo entry. Team databases can stage a receipt only through organizational quorum. */
  register(envelope: ChangeEnvelope, signature: Buffer, manifest: BrokerManifest): string {
    if (this.team) throw new Error('Team approval is required');
    return this.registerDecision(envelope, manifest, signature).receipt;
  }

  /** Trusted host entry for solo and team deployments. Workers get only the receipt-bound invoke facade. */
  registerDecision(
    envelope: ChangeEnvelope,
    manifest: BrokerManifest,
    ownerSignature?: Buffer,
    expectedPacket?: string,
  ) {
    this.refreshTeamAuthority();
    validateManifest(manifest, envelope);
    if (envelope.ownerId !== this.signer.id || manifestDigest(manifest) !== envelope.scopeSha256)
      throw new Error('Unapproved manifest');
    for (const a of manifest.actions)
      if (!this.host.adapters.has(a.tool) || !this.host.permits(envelope, a)) throw new Error('Tool grant denied');
    return this.atomic(() => {
      let signature = ownerSignature;
      let teamRecord: { decision: ReturnType<typeof verifyTeamApprovals>; proofs: StoredProof[] } | undefined;
      const req = this.team ? this.teamRequest(envelope, manifest) : undefined;
      if (expectedPacket !== undefined && packetDigest(envelope, req?.payload) !== expectedPacket)
        throw new Error('Reviewed packet changed before registration');
      if (this.team && req) {
        if (ownerSignature !== undefined) throw new Error('Team approvals must come from the protected directory');
        const approvals = this.team.approvals(req.payload);
        const decision = verifyTeamApprovals(req.policy, req.pinnedPolicyDigest, req.context, approvals, this.now());
        teamRecord = {
          decision,
          proofs: approvals.map((v) => ({ signerId: v.signerId, signature: v.signature.toString('base64') })),
        };
        signature = this.team.attest(approvalBytes(envelope));
      }
      if (!signature) throw new Error('Owner signature required');
      const receipt = checkDecision(envelope, signature, this.signer.key, this.now());
      if (envelope.phase === 'foundation' && envelope.previousReceipt === 'GENESIS') {
        this.db
          .prepare("INSERT OR IGNORE INTO streams(id,project,parent,phase) VALUES(?,?,'GENESIS','foundation')")
          .run(manifest.stream, envelope.project);
      }
      const row = this.db.prepare('SELECT * FROM streams WHERE id=?').get(manifest.stream);
      if (
        !row ||
        row.project !== envelope.project ||
        row.phase !== envelope.phase ||
        row.parent !== envelope.previousReceipt
      )
        throw new Error('Stale phase or parent');
      if (teamRecord) {
        const story = teamRecord.decision.storyId;
        if (envelope.phase === 'foundation')
          this.db.prepare('INSERT OR IGNORE INTO team_streams VALUES(?,?)').run(manifest.stream, story);
        if (this.db.prepare('SELECT story FROM team_streams WHERE stream=?').get(manifest.stream)?.story !== story)
          throw new Error('Story outside team stream');
      }
      if (envelope.phase === 'merge' && row.final_sha !== null)
        throw new Error('Candidate already merged on this stream');
      if (
        (envelope.phase.startsWith('final-') || envelope.phase === 'deploy') &&
        row.final_sha !== envelope.candidateSha
      )
        throw new Error('Final candidate mismatch');
      this.checkReviewChain(envelope, manifest);
      if (!this.db.prepare('SELECT 1 FROM runs WHERE receipt=?').get(receipt)) {
        this.db
          .prepare('INSERT INTO runs(receipt,nonce,stream,envelope,manifest) VALUES(?,?,?,?,?)')
          .run(receipt, envelope.nonce, manifest.stream, JSON.stringify(envelope), JSON.stringify(manifest));
        if (teamRecord) {
          const { decision, proofs } = teamRecord;
          this.db
            .prepare('INSERT INTO team_decisions VALUES(?,?,?,?,?)')
            .run(
              receipt,
              decision.policyDigest,
              decision.contextDigest,
              JSON.stringify(decision),
              JSON.stringify(proofs),
            );
        }
      } else if (teamRecord) {
        this.assertTeamAuthorization(receipt);
      }
      return { receipt, signature, verificationKey: this.signer.key };
    });
  }
  async claim(envelope: ChangeEnvelope, receipt: string): Promise<'claimed' | 'conflict'> {
    if (digest(approvalBytes(envelope)) !== receipt) return 'conflict';
    this.refreshTeamAuthority();
    return this.atomic(() => {
      const row = this.db.prepare('SELECT * FROM runs WHERE receipt=?').get(receipt) as unknown as Run | undefined;
      if (!row || row.state !== 'staged' || row.revoked || this.now().getTime() >= Date.parse(envelope.expiresAt))
        return 'conflict';
      try {
        this.checkReviewChain(envelope, JSON.parse(row.manifest));
        this.assertTeamAuthorization(receipt);
      } catch {
        return 'conflict';
      }
      const claimed = this.db
        .prepare('UPDATE streams SET active=? WHERE id=? AND project=? AND phase=? AND parent=? AND active IS NULL')
        .run(receipt, row.stream, envelope.project, envelope.phase, envelope.previousReceipt);
      if (!claimed.changes) return 'conflict';
      this.db.prepare("UPDATE runs SET state='active' WHERE receipt=?").run(receipt);
      return 'claimed';
    });
  }
  revoke(receipt: string) {
    this.run(receipt);
    this.db.prepare('UPDATE runs SET revoked=1 WHERE receipt=?').run(receipt);
  }
  private prepareEffect(receipt: string, id: string) {
    const run = this.run(receipt);
    const manifest: BrokerManifest = JSON.parse(run.manifest);
    const envelope: ChangeEnvelope = JSON.parse(run.envelope);
    const action = manifest.actions.find((a) => a.id === id);
    if (!action) throw new Error('Action outside signed scope');
    const adapter = this.host.adapters.get(action.tool);
    const permitted =
      action.kind === 'cleanup' && this.host.permitsOwnedCleanup
        ? this.host.permitsOwnedCleanup(envelope, action)
        : this.host.permits(envelope, action);
    if (!adapter || !permitted) throw new Error('Tool grant denied');
    const ownershipKey =
      action.kind === 'ordinary' ? undefined : digest(JSON.stringify([receipt, action.destination, action.resource]));
    return {
      run,
      manifest,
      envelope,
      action: Object.freeze(action),
      adapter,
      key: digest(JSON.stringify([receipt, id])),
      ownershipKey,
    };
  }
  /** Worker-facing facade binds the receipt server-side and accepts only a predeclared action ID. */
  async invoke(receipt: string, id: string): Promise<void> {
    if (this.team) {
      // A rotated roster can block new effects while leaving already-owned compensation available.
      const run = this.run(receipt);
      const manifest: BrokerManifest = JSON.parse(run.manifest);
      if (manifest.actions.find((a) => a.id === id)?.kind !== 'cleanup') this.refreshTeamAuthority();
    }
    const op = this.atomic(() => {
      const op = this.prepareEffect(receipt, id);
      const { run, manifest, envelope, action } = op;
      if (action.kind !== 'cleanup') this.assertTeamAuthorization(receipt);
      const previous = this.effect(receipt, id);
      if (previous?.state === 'applied') return undefined;
      if (run.state !== 'active' && !(run.state === 'reconcile' && action.kind === 'cleanup'))
        throw new Error('Inactive receipt');
      const cleanup = action.kind === 'cleanup';
      if (
        (!cleanup && run.revoked) ||
        this.now().getTime() >= Date.parse(cleanup ? manifest.cleanupUntil : envelope.expiresAt)
      )
        throw new Error('Grant expired or revoked');
      const retryCleanup = cleanup && previous?.state === 'absent' && run.state === 'reconcile';
      if (previous && !retryCleanup) throw new Error('Operation already reserved; reconcile its outcome');
      if (cleanup) {
        const seed = manifest.actions.find(
          (a) => a.kind === 'seed' && a.resource === action.resource && a.destination === action.destination,
        );
        if (!seed || this.effect(receipt, seed.id)?.state !== 'applied') throw new Error('Owned allocation required');
      } else {
        const attempted = manifest.actions.filter((a) => a.kind !== 'cleanup' && this.effect(receipt, a.id)).length;
        if (attempted >= manifest.maxEffects) throw new Error('Action budget exhausted');
      }
      if (retryCleanup) {
        this.db
          .prepare("UPDATE effects SET state='pending' WHERE receipt=? AND id=? AND state='absent'")
          .run(receipt, id);
      } else {
        this.db.prepare("INSERT INTO effects VALUES(?,?,'pending')").run(receipt, id);
      }
      return op;
    });
    if (!op) return;
    try {
      await op.adapter.apply(op.action, op.key, op.ownershipKey);
    } catch (error) {
      await this.reconcile(receipt);
      throw error;
    }
    this.db.prepare("UPDATE effects SET state='applied' WHERE receipt=? AND id=? AND state='pending'").run(receipt, id);
  }
  async reconcile(receipt: string): Promise<void> {
    this.db.prepare("UPDATE runs SET state='reconcile' WHERE receipt=? AND state='active'").run(receipt);
  }
  /** Host-only after fencing the old worker and settling the provider's in-flight requests. */
  async recoverEffect(receipt: string, id: string) {
    const op = this.prepareEffect(receipt, id);
    if (op.run.state !== 'reconcile' || this.effect(receipt, id)?.state !== 'pending')
      throw new Error('No pending reconciliation');
    const status = await op.adapter.lookup(op.action, op.key, op.ownershipKey);
    if (status !== 'applied' && status !== 'absent') return 'unknown';
    this.db.prepare("UPDATE effects SET state=? WHERE receipt=? AND id=? AND state='pending'").run(status, receipt, id);
    return status;
  }
  async finish(
    receipt: string,
    outcome: PhaseOutcome,
    next: Next,
    manual?: ManualReference,
    details?: CompletionDetails,
  ): Promise<void> {
    this.completeRun(receipt, outcome, next, manual, details);
  }
  /** Finish an already applied merge using the original provider operation. This method never submits a merge. */
  async recoverMerge(receipt: string, actionId: string): Promise<void> {
    const op = this.prepareEffect(receipt, actionId);
    const previous = this.effect(receipt, actionId);
    if (
      !this.host.confirmMerge ||
      op.envelope.phase !== 'merge' ||
      op.run.state !== 'reconcile' ||
      op.run.revoked ||
      op.action.kind !== 'ordinary' ||
      op.action.optional ||
      !previous ||
      previous.state === 'absent'
    )
      throw new Error('Unconfirmed merge operation');
    const proof = await this.host.confirmMerge(op.envelope, op.action, receipt, op.key);
    if (
      !proof ||
      proof.receipt !== receipt ||
      proof.operationKey !== op.key ||
      proof.parentCandidate !== op.envelope.candidateSha ||
      !/^[a-f0-9]{40}([a-f0-9]{24})?$/.test(proof.mergedSha) ||
      proof.branchHead !== proof.mergedSha
    )
      throw new Error('Provider merge evidence mismatch');
    this.completeRun(receipt, 'accepted', 'final-local', undefined, { nextCandidateSha: proof.mergedSha }, actionId);
  }
  private completeRun(
    receipt: string,
    outcome: PhaseOutcome,
    next: Next,
    manual?: ManualReference,
    details?: CompletionDetails,
    recoveredMergeId?: string,
  ) {
    if (outcome === 'accepted') this.refreshTeamAuthority();
    this.atomic(() => {
      const run = this.run(receipt);
      const manifest: BrokerManifest = JSON.parse(run.manifest);
      const envelope: ChangeEnvelope = JSON.parse(run.envelope);
      if (outcome === 'accepted') this.assertTeamAuthorization(receipt);
      if (recoveredMergeId) {
        if (run.state !== 'reconcile' || run.revoked || envelope.phase !== 'merge')
          throw new Error('Merge recovery no longer current');
        const confirmed = this.db
          .prepare("UPDATE effects SET state='applied' WHERE receipt=? AND id=? AND state IN ('pending','applied')")
          .run(receipt, recoveredMergeId);
        if (!confirmed.changes) throw new Error('Merge recovery no longer current');
      } else if (
        !['active', 'reconcile'].includes(run.state) ||
        (outcome === 'accepted' && (run.revoked || run.state !== 'active'))
      )
        throw new Error('Receipt cannot finish');
      for (const a of manifest.actions) {
        const state = this.effect(receipt, a.id)?.state;
        if (state === 'pending') throw new Error('Unresolved operation');
        if (a.kind === 'seed' && state === 'applied') {
          const cleanup = manifest.actions.find(
            (c) => c.kind === 'cleanup' && c.destination === a.destination && c.resource === a.resource,
          )!;
          if (this.effect(receipt, cleanup.id)?.state !== 'applied') throw new Error('Outstanding owned resource');
        }
        if (outcome === 'accepted' && !a.optional && a.kind !== 'cleanup' && state !== 'applied')
          throw new Error('Required action incomplete');
      }
      const merged = envelope.phase === 'merge' && outcome === 'accepted';
      const sha = details?.nextCandidateSha;
      if ((merged && (!sha || !/^[a-f0-9]{40}([a-f0-9]{24})?$/.test(sha))) || (!merged && sha !== undefined))
        throw new Error('Expected the trusted merge candidate');
      const finalRoute: Record<string, string> = {
        merge: 'final-local',
        'final-local': 'final-ci',
        'final-ci': 'final-health',
        'final-health': 'deploy',
      };
      if (outcome === 'accepted' && finalRoute[envelope.phase] && next !== finalRoute[envelope.phase])
        throw new Error('Final verification route required');
      if (next === 'deploy' && (String(envelope.phase) !== 'final-health' || outcome !== 'accepted'))
        throw new Error('Final verification route required');
      if (envelope.phase === 'diagnose' && outcome === 'accepted') {
        if (!['author', 'intake', 'explore', 'local', 'ci', 'final-local', 'blocked'].includes(next))
          throw new Error('Unknown recovery route');
      } else if (next !== nextPhase(envelope.phase, outcome)) throw new Error('Required phase cannot be skipped');
      const update = this.db
        .prepare(
          'UPDATE streams SET parent=?,phase=?,active=NULL,final_sha=COALESCE(?,final_sha) WHERE id=? AND active=?',
        )
        .run(receipt, next, sha ?? null, run.stream, receipt);
      if (!update.changes) throw new Error('Inactive stream');
      this.db
        .prepare("UPDATE runs SET state='finished',outcome=?,manual=? WHERE receipt=?")
        .run(outcome, JSON.stringify(manual ?? null), receipt);
      if (['intake', 'cases', 'explore', 'author', 'review'].includes(next))
        this.db.prepare('DELETE FROM reviews WHERE stream=?').run(run.stream);
      if (['intake', 'cases'].includes(next)) this.db.prepare('DELETE FROM case_plans WHERE stream=?').run(run.stream);
      if (envelope.phase === 'cases' && outcome === 'accepted')
        this.db.prepare('INSERT OR REPLACE INTO case_plans VALUES(?,?)').run(run.stream, receipt);
      if (envelope.phase === 'review' && outcome === 'accepted') {
        this.checkReviewChain(envelope, manifest);
        if (!details?.reviewVerdictSha256 || !/^[a-f0-9]{64}$/.test(details.reviewVerdictSha256))
          throw new Error('Verified independent review verdict digest required');
        this.db.prepare('INSERT INTO review_verdicts VALUES(?,?)').run(receipt, details.reviewVerdictSha256);
        this.db
          .prepare('INSERT OR REPLACE INTO reviews VALUES(?,?,?)')
          .run(run.stream, receipt, this.casePlanAnchor(run.stream).receipt);
      }
      if (merged) this.db.prepare('INSERT INTO merges VALUES(?,?,?)').run(run.stream, receipt, sha!);
      const expectedIncident = phaseIncident(
        receipt,
        envelope.phase,
        next === 'blocked' && outcome === 'accepted' ? 'blocked' : outcome,
      );
      const incident = details?.incident ?? expectedIncident;
      if (incident) {
        if (
          incident.receipt !== receipt ||
          incident.phase !== envelope.phase ||
          incident.version !== 1 ||
          (expectedIncident && incident.outcome !== expectedIncident.outcome)
        )
          throw new Error('Invalid incident scope');
        this.db
          .prepare('INSERT INTO incidents VALUES(?,?)')
          .run(receipt, JSON.stringify(phaseIncident(receipt, envelope.phase, incident.outcome)));
      }
    });
  }
  // Operator-only discovery for a draft. Return opaque references, never case data or a worker-facing listing.
  featureHistory(project: string, featureHash: string, limit = 10) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50 || !/^[a-f0-9]{64}$/.test(featureHash))
      throw new Error('Invalid feature history query');
    return this.db
      .prepare(
        `SELECT receipt, json_extract(manual,'$.indexHash') AS indexHash FROM runs
      WHERE state='finished' AND revoked=0 AND outcome='accepted' AND json_extract(envelope,'$.phase')='explore'
      AND json_extract(envelope,'$.project')=? AND json_extract(manifest,'$.featureScopeHash')=?
      AND json_extract(manual,'$.receipt')=receipt ORDER BY rowid DESC LIMIT ?`,
      )
      .all(project, featureHash, limit)
      .map((row) => ({ receipt: String(row.receipt), indexHash: String(row.indexHash) }));
  }

  // Host only. Every read names one immutable source rather than following a moving latest pointer.
  featureReference(project: string, featureHash: string, receipt: string, indexHash: string): ManualReference {
    const row = this.db
      .prepare(
        `SELECT manual FROM runs WHERE receipt=? AND state='finished'
      AND revoked=0 AND outcome='accepted' AND json_extract(envelope,'$.phase')='explore'
      AND json_extract(envelope,'$.project')=? AND json_extract(manifest,'$.featureScopeHash')=?`,
      )
      .get(receipt, project, featureHash);
    const reference: ManualReference | null = row && JSON.parse(String(row.manual));
    if (!reference || reference.receipt !== receipt || reference.indexHash !== indexHash)
      throw new Error('Accepted feature source required');
    return reference;
  }

  /** Read only the outcome of an enrolled stream. Never export its manifest or action IDs. */
  receiptState(project: string, stream: string, receipt: string) {
    const row = this.db
      .prepare(
        "SELECT state,revoked,outcome FROM runs WHERE receipt=? AND stream=? AND json_extract(envelope,'$.project')=?",
      )
      .get(receipt, stream, project);
    if (!row) return undefined;
    return { state: row.state, revoked: Boolean(row.revoked), outcome: row.outcome };
  }
  status(receipt: string) {
    const r = this.run(receipt);
    return {
      state: r.state,
      outcome: r.outcome,
      revoked: Boolean(r.revoked),
      effects: this.db.prepare('SELECT id,state FROM effects WHERE receipt=? ORDER BY id').all(receipt),
    };
  }
  /** Host can replay the journal from a durable cursor; receipt is the consumer deduplication key. */
  incidentsAfter(cursor = 0, limit = 100): { cursor: number; receipt: string; incident: LearningIncident }[] {
    if (!Number.isSafeInteger(cursor) || cursor < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 1000)
      throw new Error('Invalid journal window');
    return this.db
      .prepare('SELECT rowid AS cursor,receipt,payload FROM incidents WHERE rowid>? ORDER BY rowid LIMIT ?')
      .all(cursor, limit)
      .map((r) => ({ cursor: Number(r.cursor), receipt: String(r.receipt), incident: JSON.parse(String(r.payload)) }));
  }
}
