import { createPublicKey, verify, type KeyObject } from 'node:crypto';
import { approvalBytes, digest, phases, type ChangeEnvelope, type Phase } from './policy.ts';

export type TeamProfile = 'small' | 'medium' | 'corporate';
export type TeamRole = 'qa-engineer' | 'qa-lead' | 'maintainer' | 'release-manager';
export type TeamRisk = 'routine' | 'elevated' | 'release';

export interface TeamHuman {
  id: string;
  kind: 'human';
  publicKeyPem: string;
  roles: readonly TeamRole[];
}
/** Host-owned configuration, enrolled from the tenant's human identity directory. */
export interface TeamPolicy {
  version: 1;
  profile: TeamProfile;
  tenant: string;
  project: string;
  rosterVersion: string;
  humans: readonly TeamHuman[];
}
/** The broker resolves all fields from protected session, manifest and environment records. */
export interface TeamContext {
  envelope: ChangeEnvelope;
  tenant: string;
  storyId: string;
  environment: string;
  requesterId: string;
  capabilities: readonly string[];
  productionEffect: boolean;
}
export interface TeamApproval {
  signerId: string;
  signature: Buffer;
}
export interface TeamSlot {
  slot: string;
  roles: TeamRole[];
}
export interface TeamDecision {
  version: 1;
  profile: TeamProfile;
  tenant: string;
  project: string;
  storyId: string;
  storyRevision: string;
  phase: Phase;
  candidateSha: string;
  manifestDigest: string;
  contextDigest: string;
  artifactDigest: string;
  policyDigest: string;
  rosterDigest: string;
  rosterVersion: string;
  requesterId: string;
  environment: string;
  risk: TeamRisk;
  nonce: string;
  expiresAt: string;
  verifiedAt: string;
  approvalSignerIds: string[];
  assignedSlots: { slot: string; signerId: string }[];
}

const profiles = ['small', 'medium', 'corporate'] as const;
const roles = ['qa-engineer', 'qa-lead', 'maintainer', 'release-manager'] as const;
const hashPattern = /^[0-9a-f]{64}$/;
const shaPattern = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const riskOrder: TeamRisk[] = ['routine', 'elevated', 'release'];
const elevatedPhases: Phase[] = ['review', 'pull-request'];
const releasePhases: Phase[] = ['merge', 'deploy'];
const routineTools = [
  'browser.observe',
  'catalog.read',
  'ci.read',
  'git.propose',
  'patch.draft',
  'policy.read',
  'release.observe',
  'repo.read',
  'report.read',
  'rule.draft',
  'source.read',
  'task.draft',
];
const elevatedTools = [
  'browser.interact',
  'data.owned',
  'pr.write',
  'runner.ci',
  'runner.local',
  'slack.send',
  'teams.send',
  'jira.write',
  'ado.write',
];
// An unregistered capability gets the strongest policy until the protected policy is extended.
type Rule = { excludeRequester: boolean; slots: TeamSlot[] };
const qa: TeamSlot = { slot: 'qa', roles: ['qa-engineer', 'qa-lead', 'maintainer'] };
const lead: TeamSlot = { slot: 'qa-lead', roles: ['qa-lead'] };
const reviewer: TeamSlot = { slot: 'independent-review', roles: ['qa-lead', 'maintainer'] };
const release: TeamSlot = { slot: 'release', roles: ['release-manager', 'maintainer'] };
const operations: TeamSlot = { slot: 'operations', roles: ['maintainer', 'release-manager'] };
const rules: Record<TeamProfile, Record<TeamRisk, Rule>> = {
  small: {
    routine: { excludeRequester: false, slots: [qa] },
    elevated: { excludeRequester: true, slots: [reviewer] },
    release: { excludeRequester: true, slots: [release] },
  },
  medium: {
    routine: { excludeRequester: true, slots: [qa] },
    elevated: { excludeRequester: true, slots: [reviewer] },
    release: { excludeRequester: true, slots: [lead, release] },
  },
  corporate: {
    routine: { excludeRequester: true, slots: [{ slot: 'qa', roles: ['qa-engineer', 'qa-lead'] }] },
    elevated: { excludeRequester: true, slots: [lead, operations] },
    release: { excludeRequester: true, slots: [lead, { slot: 'release', roles: ['release-manager'] }] },
  },
};

function identifier(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._@:/-]*$/.test(value);
}
function textField(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value === value.trim() &&
    !/[\u0000-\u001f\u007f]/u.test(value)
  );
}
function compare(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}
function stronger(a: TeamRisk, b: TeamRisk) {
  return riskOrder.indexOf(a) > riskOrder.indexOf(b) ? a : b;
}

export function teamRequirements(profile: TeamProfile, phase: Phase, effectRisk: TeamRisk): Rule & { risk: TeamRisk } {
  if (!profiles.includes(profile) || !phases.includes(phase) || !riskOrder.includes(effectRisk))
    throw new Error('Unknown governance profile, phase or risk');
  const risk = stronger(
    releasePhases.includes(phase) ? 'release' : elevatedPhases.includes(phase) ? 'elevated' : 'routine',
    effectRisk,
  );
  const r = rules[profile][risk];
  return {
    risk,
    excludeRequester: r.excludeRequester,
    slots: r.slots.map((s) => ({ slot: s.slot, roles: [...s.roles] })),
  };
}

function inspectPolicy(policy: TeamPolicy) {
  if (
    !policy ||
    policy.version !== 1 ||
    !profiles.includes(policy.profile) ||
    !identifier(policy.tenant) ||
    !identifier(policy.project) ||
    !textField(policy.rosterVersion) ||
    !Array.isArray(policy.humans) ||
    !policy.humans.length
  )
    throw new Error('Invalid team policy');
  const people = new Map<string, { person: TeamHuman; key: KeyObject }>();
  const names = new Set<string>();
  const keyIds = new Set<string>();
  const members: [string, string, TeamRole[]][] = [];
  for (const person of policy.humans as readonly TeamHuman[]) {
    if (
      !person ||
      person.kind !== 'human' ||
      !identifier(person.id) ||
      names.has(person.id.toLowerCase()) ||
      !Array.isArray(person.roles) ||
      !person.roles.length ||
      new Set(person.roles).size !== person.roles.length ||
      !person.roles.every((r) => roles.includes(r)) ||
      typeof person.publicKeyPem !== 'string' ||
      !person.publicKeyPem.trim().startsWith('-----BEGIN PUBLIC KEY-----') ||
      !person.publicKeyPem.trim().endsWith('-----END PUBLIC KEY-----') ||
      person.publicKeyPem.match(/-----BEGIN /g)?.length !== 1
    )
      throw new Error('Invalid or duplicate human principal');
    const key = createPublicKey(person.publicKeyPem);
    const fingerprint = digest(key.export({ format: 'der', type: 'spki' }));
    if (key.asymmetricKeyType !== 'ed25519' || keyIds.has(fingerprint))
      throw new Error('Unique Ed25519 human key required');
    names.add(person.id.toLowerCase());
    keyIds.add(fingerprint);
    people.set(person.id, { person, key });
    members.push([person.id, fingerprint, [...person.roles].sort()]);
  }
  members.sort((a, b) => compare(a[0], b[0]));
  const rosterDigest = digest(
    JSON.stringify(['qa.team.roster.v1', policy.tenant, policy.project, policy.rosterVersion, members]),
  );
  const policyDigest = digest(
    JSON.stringify([
      'qa.team.policy.v1',
      policy.profile,
      rosterDigest,
      rules[policy.profile],
      elevatedPhases,
      releasePhases,
      routineTools,
      elevatedTools,
      'unknown-capability:release',
      'production:release',
    ]),
  );
  return { people, rosterDigest, policyDigest };
}
export function teamPolicyDigest(policy: TeamPolicy): string {
  return inspectPolicy(policy).policyDigest;
}

function approvedRequest(policy: TeamPolicy, ctx: TeamContext, policyDigest: string, rosterDigest: string) {
  const e = ctx?.envelope;
  if (
    !e ||
    ctx.tenant !== policy.tenant ||
    e.project !== policy.project ||
    !identifier(ctx.storyId) ||
    !identifier(ctx.environment) ||
    !identifier(ctx.requesterId) ||
    !identifier(e.ownerId) ||
    !textField(e.storyRevision) ||
    !phases.includes(e.phase) ||
    !hashPattern.test(e.scopeSha256) ||
    !hashPattern.test(e.artifactSha256) ||
    !shaPattern.test(e.candidateSha) ||
    !(hashPattern.test(e.previousReceipt) || (e.phase === 'foundation' && e.previousReceipt === 'GENESIS')) ||
    !/^[a-zA-Z0-9_-]{16,128}$/.test(e.nonce) ||
    !Number.isFinite(Date.parse(e.expiresAt)) ||
    typeof ctx.productionEffect !== 'boolean' ||
    !Array.isArray(ctx.capabilities) ||
    !ctx.capabilities.every(identifier)
  )
    throw new Error('Invalid or cross-tenant team request');
  const capabilities = [...new Set(ctx.capabilities)].sort();
  const production = ctx.productionEffect || /^(prod|production)(?:$|[-._:/])/i.test(ctx.environment);
  let risk: TeamRisk = production ? 'release' : 'routine';
  for (const tool of capabilities)
    risk = stronger(
      risk,
      routineTools.includes(tool) ? 'routine' : elevatedTools.includes(tool) ? 'elevated' : 'release',
    );
  const required = teamRequirements(policy.profile, e.phase, risk);
  const bytes = Buffer.from(
    JSON.stringify([
      'qa.team.approval.v1',
      policyDigest,
      rosterDigest,
      ctx.tenant,
      ctx.storyId,
      ctx.requesterId,
      ctx.environment,
      ctx.productionEffect,
      capabilities,
      digest(approvalBytes(e)),
      required,
    ]),
  );
  return { bytes, required };
}
export function teamApprovalBytes(policy: TeamPolicy, context: TeamContext): Buffer {
  const { policyDigest, rosterDigest } = inspectPolicy(policy);
  return approvedRequest(policy, context, policyDigest, rosterDigest).bytes;
}
export function teamApprovalRequirements(policy: TeamPolicy, context: TeamContext): Rule & { risk: TeamRisk } {
  const { policyDigest, rosterDigest } = inspectPolicy(policy);
  return approvedRequest(policy, context, policyDigest, rosterDigest).required;
}

/** Verify every submitted signature. A human can occupy only one required slot. */
export function verifyTeamApprovals(
  policy: TeamPolicy,
  pinnedPolicyDigest: string,
  ctx: TeamContext,
  approvals: readonly TeamApproval[],
  now = new Date(),
): TeamDecision {
  const { people, policyDigest, rosterDigest } = inspectPolicy(policy);
  if (policyDigest !== pinnedPolicyDigest) throw new Error('Pinned team policy mismatch');
  const { bytes, required } = approvedRequest(policy, ctx, policyDigest, rosterDigest);
  const e = ctx.envelope;
  if (!Number.isFinite(now.getTime()) || now.getTime() >= Date.parse(e.expiresAt))
    throw new Error('Team approval expired');
  if (!Array.isArray(approvals) || approvals.length > people.size) throw new Error('Invalid human approval set');
  const eligible = new Map<string, readonly TeamRole[]>();
  for (const approval of approvals) {
    const signer = approval && people.get(approval.signerId);
    if (
      !signer ||
      !Buffer.isBuffer(approval.signature) ||
      eligible.has(approval.signerId) ||
      (required.excludeRequester && approval.signerId.toLowerCase() === ctx.requesterId.toLowerCase()) ||
      !required.slots.some((s) => s.roles.some((role) => signer.person.roles.includes(role))) ||
      !verify(null, bytes, signer.key, approval.signature)
    )
      throw new Error('Invalid or ineligible independent human approval');
    eligible.set(approval.signerId, signer.person.roles);
  }
  const approvalSignerIds = [...eligible.keys()].sort();
  function assign(index: number, used: Set<string>): TeamDecision['assignedSlots'] | undefined {
    const slot = required.slots[index];
    if (!slot) return [];
    for (const signerId of approvalSignerIds) {
      if (used.has(signerId) || !slot.roles.some((role) => eligible.get(signerId)!.includes(role))) continue;
      const remaining = assign(index + 1, new Set([...used, signerId]));
      if (remaining) return [{ slot: slot.slot, signerId }, ...remaining];
    }
  }
  const assignedSlots = assign(0, new Set());
  if (!assignedSlots) throw new Error('Independent human role quorum required');
  return {
    version: 1,
    profile: policy.profile,
    tenant: ctx.tenant,
    project: e.project,
    storyId: ctx.storyId,
    storyRevision: e.storyRevision,
    phase: e.phase,
    candidateSha: e.candidateSha,
    manifestDigest: e.scopeSha256,
    contextDigest: digest(bytes),
    artifactDigest: e.artifactSha256,
    policyDigest,
    rosterDigest,
    rosterVersion: policy.rosterVersion,
    requesterId: ctx.requesterId,
    environment: ctx.environment,
    risk: required.risk,
    nonce: e.nonce,
    expiresAt: e.expiresAt,
    verifiedAt: now.toISOString(),
    approvalSignerIds,
    assignedSlots,
  };
}
