import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import test from 'node:test';
import { digest, type ChangeEnvelope } from '../src/policy.ts';
import {
  teamApprovalBytes,
  teamPolicyDigest,
  teamRequirements,
  verifyTeamApprovals,
  type TeamApproval,
  type TeamContext,
  type TeamHuman,
  type TeamPolicy,
  type TeamProfile,
  type TeamRole,
} from '../src/team-governance.ts';

function caseFile(profile: TeamProfile, phase: ChangeEnvelope['phase'] = 'intake') {
  const envelope: ChangeEnvelope = {
    project: 'qa-project',
    storyRevision: 'ISSUE-17/r4',
    phase,
    candidateSha: 'a'.repeat(40),
    artifactSha256: digest('case table'),
    scopeSha256: digest('manifest'),
    previousReceipt: digest('parent'),
    ownerId: 'project-owner',
    nonce: randomUUID(),
    expiresAt: '2030-01-01T00:05:00Z',
  };
  const entries: [string, TeamRole[]][] = [
    ['requester', ['qa-engineer', 'release-manager']],
    ['qa1', ['qa-engineer']],
    ['dual', ['qa-lead', 'release-manager']],
    ['lead', ['qa-lead']],
    ['maintainer', ['maintainer']],
  ];
  const people = entries.map(([id, roles]) => ({ id, roles, ...generateKeyPairSync('ed25519') }));
  const policy: TeamPolicy = {
    version: 1,
    profile,
    tenant: 'tenant-a',
    project: envelope.project,
    rosterVersion: 'directory-4',
    humans: people.map((p) => ({
      kind: 'human',
      id: p.id,
      roles: p.roles,
      publicKeyPem: String(p.publicKey.export({ format: 'pem', type: 'spki' })),
    })),
  };
  const ctx: TeamContext = {
    envelope,
    tenant: policy.tenant,
    storyId: 'ISSUE-17',
    environment: 'qa',
    requesterId: 'requester',
    capabilities: ['repo.read'],
    productionEffect: false,
  };
  const now = new Date('2030-01-01T00:00:00Z');
  const pin = teamPolicyDigest(policy);
  function approvals(ids: string[], context = ctx, currentPolicy = policy): TeamApproval[] {
    const bytes = teamApprovalBytes(currentPolicy, context);
    return ids.map((id) => ({
      signerId: id,
      signature: sign(null, bytes, people.find((p) => p.id === id)!.privateKey),
    }));
  }
  const check = (ids: string[], context = ctx) =>
    verifyTeamApprovals(policy, pin, context, approvals(ids, context), now);
  return { policy, ctx, approvals, check, now, pin };
}

test('small teams can delegate a routine decision and reserve independent sign-off for a release', () => {
  const s = caseFile('small');
  assert.equal(s.check(['qa1']).assignedSlots[0]?.signerId, 'qa1');
  assert.deepEqual(s.check(['requester']).approvalSignerIds, ['requester']);
  const release = { ...s.ctx, envelope: { ...s.ctx.envelope, phase: 'deploy' as const } };
  assert.throws(() => s.check(['requester'], release), /independent/);
  assert.throws(() => s.check(['qa1'], release), /ineligible/);
  assert.equal(s.check(['maintainer'], release).risk, 'release');
});
test('medium teams exclude the requester and require two different humans for merging', () => {
  const s = caseFile('medium');
  assert.throws(() => s.check(['requester']), /independent/);
  const merge = { ...s.ctx, envelope: { ...s.ctx.envelope, phase: 'merge' as const } };
  assert.throws(() => s.check(['dual'], merge), /quorum/);
  assert.throws(() => s.check(['dual', 'dual'], merge), /human approval/);
  assert.deepEqual(s.check(['lead', 'maintainer'], merge).assignedSlots, [
    { slot: 'qa-lead', signerId: 'lead' },
    { slot: 'release', signerId: 'maintainer' },
  ]);
});
test('corporate controls escalate production effects and unknown tools in every phase', () => {
  const s = caseFile('corporate');
  const contexts = [
    { ...s.ctx, productionEffect: true },
    { ...s.ctx, environment: 'prod-eu' },
    { ...s.ctx, capabilities: ['custom.unregistered'] },
    { ...s.ctx, capabilities: ['release.apply'] },
    { ...s.ctx, envelope: { ...s.ctx.envelope, phase: 'merge' as const } },
  ];
  for (const context of contexts) {
    assert.throws(() => s.check(['lead'], context), /quorum/);
    assert.throws(() => s.check(['lead', 'maintainer'], context), /ineligible/);
    const decision = s.check(['dual', 'lead'], context);
    assert.equal(decision.risk, 'release');
    // Assign the multi-role person to release so the QA-only person can fill the first slot.
    assert.deepEqual(decision.assignedSlots, [
      { slot: 'qa-lead', signerId: 'lead' },
      { slot: 'release', signerId: 'dual' },
    ]);
    assert.equal(decision.nonce, context.envelope.nonce);
    assert.equal(decision.manifestDigest, context.envelope.scopeSha256);
    assert.equal(decision.verifiedAt, s.now.toISOString());
  }
  const publication = { ...s.ctx, capabilities: ['pr.write'] };
  assert.equal(s.check(['lead', 'maintainer'], publication).risk, 'elevated');
  assert.equal(s.check(['qa1']).risk, 'routine');
});
test('original human signatures bind story, candidate, receipt, policy, requester, environment and effects', () => {
  const s = caseFile('medium');
  const original = s.approvals(['qa1']);
  const e = s.ctx.envelope;
  const changed: TeamContext[] = [
    { ...s.ctx, tenant: 'tenant-b' },
    { ...s.ctx, storyId: 'different' },
    { ...s.ctx, requesterId: 'new-requester' },
    { ...s.ctx, environment: 'staging' },
    { ...s.ctx, productionEffect: true },
    { ...s.ctx, capabilities: ['catalog.read'] },
    ...[
      { project: 'another-project' },
      { storyRevision: 'new-revision' },
      { candidateSha: 'c'.repeat(40) },
      { phase: 'cases' as const },
      { artifactSha256: digest('changed') },
      { scopeSha256: digest('different') },
      { previousReceipt: digest('other') },
      { ownerId: 'another-owner' },
      { nonce: randomUUID() },
      { expiresAt: '2030-01-02T23:00:00Z' },
    ].map((change) => ({ ...s.ctx, envelope: { ...e, ...change } })),
  ];
  for (const ctx of changed) assert.throws(() => verifyTeamApprovals(s.policy, s.pin, ctx, original, s.now));
  assert.throws(() => verifyTeamApprovals(s.policy, s.pin, s.ctx, original, new Date(e.expiresAt)), /expired/);
  const rotated = { ...s.policy, rosterVersion: 'directory-5' };
  assert.throws(() => verifyTeamApprovals(rotated, s.pin, s.ctx, original, s.now), /pin/i);
  assert.throws(() => verifyTeamApprovals(rotated, teamPolicyDigest(rotated), s.ctx, original, s.now), /approval/);
  const switched = { ...s.policy, profile: 'small' as const };
  assert.throws(() => verifyTeamApprovals(switched, s.pin, s.ctx, original, s.now), /pin/i);
});
test('roster enrollment permits only distinct named humans, scoped roles and Ed25519 public keys', () => {
  const s = caseFile('corporate');
  const first = s.policy.humans[0]!;
  const second = s.policy.humans[1]!;
  function replaceFirst(value: Partial<TeamHuman>) {
    return { ...s.policy, humans: [{ ...first, ...value }, ...s.policy.humans.slice(1)] };
  }
  for (const kind of ['model', 'service', 'bot'])
    assert.throws(() => teamPolicyDigest(replaceFirst({ kind: kind as 'human' })), /principal/);
  assert.throws(() => teamPolicyDigest(replaceFirst({ id: second.id.toUpperCase() })), /principal/);
  assert.throws(() => teamPolicyDigest(replaceFirst({ publicKeyPem: second.publicKeyPem })), /unique/i);
  assert.throws(() => teamPolicyDigest(replaceFirst({ roles: ['all' as TeamRole] })), /principal/);
  const ec = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  assert.throws(
    () =>
      teamPolicyDigest(replaceFirst({ publicKeyPem: String(ec.publicKey.export({ format: 'pem', type: 'spki' })) })),
    /Ed25519/,
  );
  assert.throws(
    () =>
      teamPolicyDigest(replaceFirst({ publicKeyPem: String(ec.privateKey.export({ format: 'pem', type: 'pkcs8' })) })),
    /principal/,
  );
  const raw = s.approvals(['qa1']);
  assert.throws(
    () => verifyTeamApprovals(s.policy, s.pin, s.ctx, [{ ...raw[0]!, signerId: 'external-service' }], s.now),
    /approval/,
  );
});
test('equivalent ordering yields stable policy and signature bytes; callers cannot mutate quorum rules', () => {
  const s = caseFile('corporate');
  const reordered = {
    ...s.policy,
    humans: [...s.policy.humans].reverse().map((p) => ({ ...p, roles: [...p.roles].reverse() })),
  };
  assert.equal(teamPolicyDigest(reordered), s.pin);
  const ctx = { ...s.ctx, capabilities: ['source.read', 'repo.read'] };
  assert.deepEqual(
    teamApprovalBytes(reordered, { ...ctx, capabilities: ['repo.read', 'source.read', 'repo.read'] }),
    teamApprovalBytes(s.policy, ctx),
  );
  teamRequirements('corporate', 'merge', 'routine').slots.length = 0;
  assert.equal(teamRequirements('corporate', 'merge', 'routine').slots.length, 2);
});
