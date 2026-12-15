import { design } from './case-design-fixture.ts';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { LocalApprovalBroker, type BrokerAction, type BrokerManifest } from '../src/broker.ts';
import { featureScopeHash, type ManualReference } from '../src/manual-memory.ts';
import { EvidenceJournal } from '../src/evidence.ts';
import { planningActions, qaTasks } from '../src/planning-tasks.ts';
import { approvalBytes, digest, type ChangeEnvelope, type Phase, type StoryPlan } from '../src/policy.ts';
import { createSupervisedHost, type SupervisedHostOptions, type SupervisedResolvers } from '../src/supervised-host.ts';

test('supervised path checks owner and candidate, restricts worker effects and journals a real verified fixture', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'qa-supervised-'));
  const owner = generateKeyPairSync('ed25519');
  const fixedTime = new Date('2026-12-10T10:00:00Z');
  const sha = 'a'.repeat(40);
  let currentSha = sha;
  const effects: string[] = [];
  const resources = new Set<string>();
  const broker = new LocalApprovalBroker(join(dir, 'broker.sqlite'), {
    ownerId: 'owner',
    ownerKey: owner.publicKey,
    now: () => fixedTime,
    permits: (_, action) => action.destination === 'synthetic-workspace',
    adapters: new Map(
      ['project.read', 'feature.read', 'fixture.seed', 'fixture.cleanup', 'qa.task.ensure'].map((tool) => [
        tool,
        {
          async apply(action: BrokerAction, _key: string, ownership?: string) {
            if (action.kind === 'seed') resources.add(ownership!);
            if (action.kind === 'cleanup') assert.ok(resources.delete(ownership!));
            effects.push(action.id);
          },
          async lookup() {
            return 'unknown' as const;
          },
        },
      ]),
    ),
  });
  const journal = new EvidenceJournal(dir, {
    local: generateKeyPairSync('ed25519').publicKey,
    ci: generateKeyPairSync('ed25519').publicKey,
    owner: owner.publicKey,
    maxAgeMs: 60000,
  });
  t.after(() => {
    broker.close();
    journal.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const unavailable = async (): Promise<never> => {
    throw new Error('Unexpected resolver');
  };
  const plan: StoryPlan = {
    criteria: ['AC1'],
    requested: 1,
    cases: [
      {
        design,
        automationScore: 100,
        id: 'C1',
        kind: 'functional',
        criteria: ['AC1'],
        intentKey: 'save',
        expected: 'Saved',
      },
      {
        design,
        automationScore: 100,
        id: 'E1',
        kind: 'e2e',
        criteria: ['AC1'],
        intentKey: 'reopen',
        expected: 'Still saved',
      },
    ],
  };
  const source = { provider: 'spec', project: 'demo', key: 'D1', revision: '1' };
  let e: ChangeEnvelope;
  let manifest: BrokerManifest;
  let previous: ManualReference | undefined;
  let unavailableHint: 'redactor' | 'retention' | undefined;
  let selectedCases = ['C1', 'E1'];
  let staleInvoke: ((id: string) => Promise<unknown>) | undefined;
  const resolvers: SupervisedResolvers = {
    async draft(id) {
      assert.equal(id, 'approved-draft');
      return { envelope: e, manifest };
    },
    async candidate() {
      return { project: 'demo', storyRevision: '1', sha: currentSha };
    },
    async grant(_, role) {
      return {
        identity: role + '-identity',
        model: role === 'orchestrator' ? 'astra' : 'standard',
        reasoning: role === 'orchestrator' ? 'high' : 'medium',
        actionIds:
          role === 'manual-tester'
            ? previous
              ? ['seed-C1', 'recall']
              : ['seed-C1']
            : role === 'feature-expert' && previous
              ? ['recall']
              : role === 'orchestrator'
                ? ['read']
                : [],
      };
    },
    async reviewedStory() {
      return {
        ref: source,
        contentHash: digest('reviewed source'),
        feature: 'drafts',
        actors: ['editor'],
        criteria: [{ id: 'AC1', behavior: 'Save the edit.', oracle: 'Title after reopening.', risk: 'high' }],
        unresolved: [],
      };
    },
    async caseArtifact() {
      return { plan, sourceCriteria: plan.criteria };
    },
    async caseArtifactByHash(_, hash) {
      assert.equal(hash, digest(JSON.stringify(plan)));
      return { plan, sourceCriteria: plan.criteria };
    },
    reviewArtifact: unavailable,
    manualReference: unavailable,
    finalCandidate: unavailable,
    diagnosis: unavailable,
    catalog: unavailable,
    runIdentity: unavailable,
    signedCompletion: unavailable,
    mergedCandidate: unavailable,
    async manual() {
      return {
        plan: {
          workspace: dir,
          caseIds: selectedCases,
          scope: {
            project: 'demo',
            storyRevision: '1',
            story: source,
            feature: 'drafts',
            memory: { tenant: 'sandbox', contractHash: digest('draft-api-v1') },
            appBuild: sha,
            environment: 'qa',
            planHash: digest(JSON.stringify(plan)),
            contextHash: digest('map'),
          },
        },
        allocations: [{ caseId: 'C1', resourceId: 'owned-draft', seedAction: 'seed-C1', cleanupAction: 'retire-C1' }],
        redactText: (s) => {
          if (unavailableHint === 'redactor') throw new Error('private diagnostic ' + s);
          return s;
        },
      };
    },
    async fixtureAbsent() {
      return resources.size === 0;
    },
    async filteredResult() {
      return { features: ['draft'] };
    },
  };
  const worker: SupervisedHostOptions['worker'] = async (task, invoke) => {
    if (task.phase === 'foundation') {
      await assert.rejects(invoke('outside'), /outside/);
      assert.deepEqual(await invoke('read'), { features: ['draft'] });
      staleInvoke = invoke;
    }
    if (task.mode === 'feature-map') {
      assert.equal(task.feature, 'drafts');
      if (unavailableHint) {
        await assert.rejects(invoke('recall'), (error: unknown) => {
          assert.ok(error instanceof Error);
          assert.equal(error.message, 'Feature evidence unavailable');
          assert.equal(error.cause, undefined);
          assert.deepEqual(Object.keys(error), []);
          return true;
        });
        // An agent cannot acknowledge a mandatory read it never received.
        return { outcome: 'accepted' };
      }
      if (previous) {
        const hint = (await invoke('recall')) as { steps: unknown[] };
        assert.deepEqual(hint.steps, [{ routeTemplate: '/drafts', action: 'read', locator: 'draft' }]);
        await assert.rejects(invoke('recall'), /outside worker assignment/);
      }
    }
    if (task.mode !== 'manual-case') return { outcome: 'accepted' };
    if (previous) await assert.rejects(invoke('recall'), /outside approved mapping/);
    if (task.caseId === 'C1') {
      await assert.rejects(invoke('retire-C1'), /outside/);
      assert.equal(await invoke('seed-C1'), 'owned-draft');
    } else {
      await assert.rejects(invoke('seed-C1'), /outside/);
    }
    return {
      outcome: 'accepted',
      observation: {
        story: source,
        appBuild: sha,
        caseId: task.caseId!,
        outcome: 'passed',
        expected: 'Saved',
        actual: 'Saved',
        steps: [
          { routeTemplate: '/drafts', action: 'read', locator: 'draft', visibleBefore: 'list', visibleAfter: 'Saved' },
        ],
        dataRecipe: 'own draft',
        cleanup: task.caseId === 'C1' ? 'verified' : 'not-needed',
        privateEvidenceIds: [],
      },
    };
  };
  const host = createSupervisedHost({
    broker,
    evidence: journal,
    ownerKey: owner.publicKey,
    resolvers,
    worker,
    now: () => fixedTime,
    profiles: { orchestrator: { model: 'astra', reasoning: 'high' }, maximal: { model: 'astra', reasoning: 'max' } },
    async withTargetLock(_e, work) {
      return work();
    },
  });
  function action(id: string, tool: string, kind: BrokerAction['kind']): BrokerAction {
    return {
      id,
      tool,
      destination: 'synthetic-workspace',
      argsJson: '{}',
      kind,
      ...(kind === 'ordinary' ? {} : { resource: 'owned-draft' }),
    };
  }
  const series = ['read', ...qaTasks.map((_, i) => 'qa-planning-' + i)];
  const completed = [...series, 'seed-C1', 'retire-C1'];
  async function explore(key: string) {
    const startingEffects = effects.length;
    source.key = key;
    let parent = 'GENESIS';
    for (const phase of ['foundation', 'intake', 'cases', 'explore'] satisfies Phase[]) {
      const actions =
        phase === 'foundation'
          ? [action('read', 'project.read', 'ordinary')]
          : phase === 'explore'
            ? [action('seed-C1', 'fixture.seed', 'seed'), action('retire-C1', 'fixture.cleanup', 'cleanup')]
            : [];
      if (phase === 'intake') {
        const estimate = {
          low: 1,
          likely: 2,
          high: 3,
          basis: 'One reviewed editor criterion with an existing fixture.',
        };
        actions.push(
          ...planningActions(
            {
              ref: source,
              contentHash: digest('reviewed source'),
              feature: 'drafts',
              actors: ['editor'],
              criteria: [{ id: 'AC1', behavior: 'Save the edit.', oracle: 'Title after reopening.', risk: 'high' }],
              unresolved: [],
            },
            '1',
            'synthetic-workspace',
            {
              reviewer: 'qa',
              estimates: {
                'QA Manual Testing': estimate,
                'QA Test Case Creation': estimate,
                'QA Automation': estimate,
              },
            },
          ),
        );
      }
      manifest = { stream: 'demo/' + key, actions, maxEffects: 3, cleanupUntil: '2026-12-10T12:00:00Z' };
      e = {
        project: 'demo',
        storyRevision: '1',
        phase,
        artifactSha256: phase === 'cases' ? digest(JSON.stringify(plan)) : digest('synthetic artifact'),
        candidateSha: sha,
        previousReceipt: parent,
        scopeSha256: digest('unprepared'),
        ownerId: 'owner',
        expiresAt: '2026-12-10T11:00:00Z',
        nonce: randomUUID(),
      };
      if (phase === 'explore') {
        const { plan } = await resolvers.manual(e);
        manifest.featureScopeHash = featureScopeHash(plan.scope);
        if (previous)
          actions.push({
            ...action('recall', 'feature.read', 'ordinary'),
            argsJson: JSON.stringify({ receipt: previous.receipt, indexHash: previous.indexHash, caseId: 'C1' }),
          });
      }
      const { envelope } = await host.prepare('approved-draft');
      const signature = sign(null, approvalBytes(envelope), owner.privateKey);
      if (phase === 'foundation') {
        await assert.rejects(host.apply('approved-draft', Buffer.from('unsigned')), /signature/);
        currentSha = 'b'.repeat(40);
        await assert.rejects(host.apply('approved-draft', signature), /candidate/);
        currentSha = sha;
      }
      if (phase === 'explore') {
        const approved = manifest.featureScopeHash;
        manifest.featureScopeHash = digest('other feature');
        await assert.rejects(host.apply('approved-draft', signature), /signature/);
        manifest.featureScopeHash = approved;
        selectedCases = ['C1'];
        await assert.rejects(host.apply('approved-draft', signature), /accepted plan order/);
        assert.deepEqual(effects.slice(startingEffects), series);
        selectedCases = ['C1', 'E1'];
      }
      const result = await host.apply('approved-draft', signature);
      assert.equal(result.outcome, 'accepted');
      parent = result.receipt;
      if (phase === 'foundation') await assert.rejects(staleInvoke!('read'), /outside/);
      if (phase === 'explore') {
        assert.ok(result.manual?.indexHash);
        return result.manual;
      }
    }
    throw new Error('Exploration missing');
  }
  previous = await explore('D1');
  const hash = manifest!.featureScopeHash!;
  const { receipt, indexHash } = previous;
  assert.deepEqual(broker.featureHistory('demo', hash), [{ receipt, indexHash }]);
  assert.deepEqual(broker.featureHistory('other', hash), []);
  assert.deepEqual(broker.featureHistory('demo', digest('another feature')), []);
  assert.throws(() => broker.featureHistory('demo', hash, 51), /Invalid feature history/);
  assert.throws(() => broker.featureReference('demo', hash, receipt, digest('wrong')), /Accepted feature/);
  const current = await explore('D2');
  assert.deepEqual(effects, [...completed, ...series, 'recall', 'seed-C1', 'retire-C1']);
  assert.notEqual(current.scopeHash, previous.scopeHash);
  assert.deepEqual(broker.featureReference('demo', hash, receipt, indexHash), previous);
  for (const failure of ['redactor', 'retention'] as const) {
    unavailableHint = failure;
    if (failure === 'retention') rmSync(join(dir, '.qa-private', 'manual', previous.scopeHash, receipt, 'index.json'));
    const start = effects.length;
    await assert.rejects(explore('missing-' + failure), /Required feature evidence was not delivered/);
    assert.deepEqual(effects.slice(start), [...series, 'recall']);
  }
  broker.revoke(receipt);
  assert.throws(() => broker.featureReference('demo', hash, receipt, indexHash), /Accepted feature/);
  assert.deepEqual(broker.featureHistory('demo', hash), [{ receipt: current.receipt, indexHash: current.indexHash }]);
  assert.equal(resources.size, 0);
});
