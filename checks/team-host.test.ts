import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign, type KeyObject } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import {
  LocalApprovalBroker,
  manifestDigest,
  type BrokerAction,
  type BrokerHost,
  type BrokerManifest,
  type BrokerTeamHost,
} from '../src/broker.ts';
import { EvidenceJournal } from '../src/evidence.ts';
import { runHeadlessCommand } from '../src/headless-cli.ts';
import { approvalBytes, digest, type ChangeEnvelope } from '../src/policy.ts';
import { createSupervisedHost, type SupervisedHostOptions, type SupervisedResolvers } from '../src/supervised-host.ts';
import { teamPolicyDigest, type TeamPolicy, type TeamProfile, type TeamRole } from '../src/team-governance.ts';

function action(id: string, kind: BrokerAction['kind'] = 'ordinary'): BrokerAction {
  return {
    id,
    kind,
    tool: kind === 'ordinary' ? 'repo.read' : 'data.owned',
    destination: 'acme/shop/qa',
    argsJson: '{}',
    ...(kind === 'ordinary' ? {} : { resource: 'record-17' }),
  };
}

function setup(t: TestContext, profile: TeamProfile, actions = [action('inspect')]) {
  const dir = mkdtempSync(join(tmpdir(), 'qa-team-host-'));
  const path = join(dir, 'approvals.sqlite');
  const service = generateKeyPairSync('ed25519');
  const humanKeys = new Map<string, KeyObject>();
  const roles: [string, TeamRole][] = [
    ['requester', 'qa-engineer'],
    ['qa', 'qa-engineer'],
    ['lead', 'qa-lead'],
    ['release', 'release-manager'],
  ];
  const policy: TeamPolicy = {
    version: 1,
    profile,
    tenant: 'acme',
    project: 'shop',
    rosterVersion: 'directory-1',
    humans: roles.map(([id, role]) => {
      const key = generateKeyPairSync('ed25519');
      humanKeys.set(id, key.privateKey);
      return {
        id,
        kind: 'human',
        roles: [role],
        publicKeyPem: key.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      };
    }),
  };
  const state = {
    policy,
    generation: 1,
    tenant: 'acme',
    production: false,
    story: 'QA-17',
    permitted: true,
    attestations: 0,
  };
  const ballots = new Map<string, { signerId: string; signature: Buffer }[]>();
  const applied: string[] = [];
  const team: BrokerTeamHost = {
    tenant: 'acme',
    project: 'shop',
    profile,
    authority: () => ({
      policy: state.policy,
      pinnedPolicyDigest: teamPolicyDigest(state.policy),
      generation: state.generation,
    }),
    subject: () => ({ storyId: state.story, requesterId: 'requester', environment: 'qa' }),
    classify: (_, a) => ({
      tenant: state.tenant,
      project: 'shop',
      environment: 'qa',
      capabilities: [a.tool],
      productionEffect: state.production,
    }),
    approvals: (key) => ballots.get(key) ?? [],
    attest(bytes) {
      state.attestations++;
      return sign(null, bytes, service.privateKey);
    },
  };
  const adapter = {
    async apply(a: BrokerAction) {
      applied.push(a.id);
    },
    async lookup() {
      return 'applied' as const;
    },
  };
  const config: BrokerHost = {
    team,
    ownerId: 'approval-service',
    ownerKey: service.publicKey,
    permits: () => state.permitted,
    permitsOwnedCleanup: (_, a) => a.kind === 'cleanup' && a.destination === 'acme/shop/qa',
    adapters: new Map([
      ['repo.read', adapter],
      ['data.owned', adapter],
    ]),
  };
  const broker = new LocalApprovalBroker(path, config);
  const journal = new EvidenceJournal(dir, {
    owner: service.publicKey,
    local: generateKeyPairSync('ed25519').publicKey,
    ci: generateKeyPairSync('ed25519').publicKey,
    maxAgeMs: 60000,
  });
  t.after(() => {
    broker.close();
    journal.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const manifest: BrokerManifest = {
    stream: 'story-stream',
    maxEffects: actions.length,
    actions,
    cleanupUntil: '2099-01-02T00:00:00Z',
  };
  const envelope: ChangeEnvelope = {
    project: 'shop',
    storyRevision: '1',
    phase: 'foundation',
    artifactSha256: digest('proposal'),
    candidateSha: 'a'.repeat(40),
    previousReceipt: 'GENESIS',
    scopeSha256: manifestDigest(manifest),
    ownerId: 'approval-service',
    expiresAt: '2099-01-01T00:00:00Z',
    nonce: randomUUID(),
  };
  const unused = async (): Promise<never> => {
    throw new Error('Unexpected resolver');
  };
  const resolvers: SupervisedResolvers = {
    draft: async () => ({ envelope, manifest }),
    candidate: async (e) => ({ sha: e.candidateSha, project: 'shop', storyRevision: '1' }),
    grant: async () => ({
      identity: 'orchestrator-instance',
      model: 'astra',
      reasoning: 'high',
      actionIds: ['inspect'],
    }),
    caseArtifact: unused,
    caseArtifactByHash: unused,
    reviewArtifact: unused,
    manual: unused,
    manualReference: unused,
    fixtureAbsent: unused,
    finalCandidate: unused,
    mergedCandidate: unused,
    diagnosis: unused,
    catalog: unused,
    runIdentity: unused,
    signedCompletion: unused,
  };
  const options: SupervisedHostOptions = {
    broker,
    evidence: journal,
    ownerKey: service.publicKey,
    resolvers,
    profiles: { orchestrator: { model: 'astra', reasoning: 'high' }, maximal: { model: 'astra', reasoning: 'max' } },
    worker: async (_task, invoke) => {
      await invoke('inspect');
      return { outcome: 'accepted' };
    },
    withTargetLock: async (_e, fn) => fn(),
  };
  const host = createSupervisedHost(options);
  async function vote(ids: string[]) {
    const draft = await host.prepare('draft');
    const teamApproval = draft.teamApproval!;
    const bytes = Buffer.from(teamApproval.signingBytes, 'base64');
    ballots.set(
      teamApproval.payloadDigest,
      ids.map((id) => ({ signerId: id, signature: sign(null, bytes, humanKeys.get(id)!) })),
    );
    return teamApproval;
  }
  return { path, service, state, applied, ballots, config, broker, journal, manifest, envelope, host, options, vote };
}

test('headless corporate requests expose the actual quorum packet and apply only protected votes', async (t) => {
  const f = setup(t, 'corporate');
  f.state.production = true;
  const prepared = await runHeadlessCommand(f.options, 'prepare', 'draft');
  const draft = await f.host.prepare('draft');
  assert.deepEqual(prepared.packet.approval, { mode: 'team', ...draft.teamApproval });
  await f.vote(['lead']);
  await assert.rejects(runHeadlessCommand(f.options, 'apply', 'draft'), /quorum/);
  assert.deepEqual(f.applied, []);
  await f.vote(['lead', 'release']);
  const applied = await runHeadlessCommand(f.options, 'apply', 'draft');
  assert.equal(applied.code, 0);
  assert.equal(applied.packet.receipt, prepared.packet.receipt);
  assert.deepEqual(f.applied, ['inspect']);
});

for (const profile of ['small', 'medium', 'corporate'] as const) {
  test(profile + ' uses distributed human approvals through the ordinary supervised entry', async (t) => {
    const f = setup(t, profile);
    const draft = await f.host.prepare('draft');
    assert.equal(draft.teamApproval?.profile, profile);
    await assert.rejects(f.host.apply('draft'), /quorum/);
    assert.equal(f.state.attestations, 0);
    const signer = profile === 'small' ? 'requester' : 'qa';
    const req = await f.vote([signer]);
    assert.equal(req.requirements.risk, 'routine');
    const result = await f.host.apply('draft');
    assert.equal(result.next, 'intake');
    assert.deepEqual(f.applied, ['inspect']);
    const replacement = new LocalApprovalBroker(f.path, f.config);
    try {
      const decision = replacement.teamDecision(result.receipt);
      assert.deepEqual(decision.approvalSignerIds, [signer]);
      assert.equal(decision.contextDigest, req.payloadDigest);
    } finally {
      replacement.close();
    }
  });
}

test('corporate policy enforces target classification and quorum on both host and raw broker registration', async (t) => {
  const f = setup(t, 'corporate');
  f.state.production = true;
  let req = await f.vote(['lead']);
  assert.equal(req.requirements.risk, 'release');
  await assert.rejects(f.host.apply('draft'), /quorum/);
  const solo = sign(null, approvalBytes(f.envelope), f.service.privateKey);
  assert.throws(() => f.broker.register(f.envelope, solo, f.manifest), /Team approval/);
  await assert.rejects(f.host.apply('draft', solo), /protected directory/);
  assert.deepEqual(f.applied, []);
  req = await f.vote(['lead', 'release']);
  f.state.tenant = 'unrelated';
  await assert.rejects(f.host.apply('draft'), /outside approved tenant/);
  f.state.tenant = 'acme';
  const result = await f.host.apply('draft');
  assert.equal(f.broker.teamDecision(result.receipt).policyDigest, req.policyDigest);
  assert.deepEqual(f.broker.teamDecision(result.receipt).approvalSignerIds, ['lead', 'release']);
  assert.throws(() => new LocalApprovalBroker(f.path, { ...f.config, team: undefined }), /deployment identity/);
  assert.throws(
    () => new LocalApprovalBroker(f.path, { ...f.config, team: { ...f.config.team!, tenant: 'other' } }),
    /deployment identity/,
  );
  assert.throws(
    () => new LocalApprovalBroker(f.path, { ...f.config, team: { ...f.config.team!, profile: 'small' } }),
    /deployment identity/,
  );
});

test('withdrawal immediately blocks new effects while a bounded cleanup removes an already-owned allocation', async (t) => {
  const f = setup(t, 'corporate', [action('seed', 'seed'), action('inspect'), action('remove', 'cleanup')]);
  const req = await f.vote(['lead', 'release']);
  const { receipt } = f.broker.registerDecision(f.envelope, f.manifest);
  assert.equal(await f.broker.claim(f.envelope, receipt), 'claimed');
  await f.broker.invoke(receipt, 'seed');
  f.ballots.delete(req.payloadDigest);
  await assert.rejects(f.broker.invoke(receipt, 'inspect'), /withdrawn/);
  f.state.permitted = false;
  await f.broker.invoke(receipt, 'remove');
  assert.deepEqual(f.applied, ['seed', 'remove']);
  await assert.rejects(f.broker.finish(receipt, 'accepted', 'intake'), /withdrawn/);
  await f.broker.finish(receipt, 'failed', 'blocked');
});

test('a changed roster invalidates staged votes and stale service processes cannot restore the old authority', async (t) => {
  const f = setup(t, 'medium');
  await f.vote(['qa']);
  const { receipt } = f.broker.registerDecision(f.envelope, f.manifest);
  const original = f.state.policy;
  f.state.policy = { ...original, rosterVersion: 'directory-2' };
  f.state.generation = 2;
  assert.equal(await f.broker.claim(f.envelope, receipt), 'conflict');
  f.state.policy = original;
  f.state.generation = 1;
  await assert.rejects(f.broker.claim(f.envelope, receipt), /Stale team policy/);
  assert.deepEqual(f.applied, []);
});
