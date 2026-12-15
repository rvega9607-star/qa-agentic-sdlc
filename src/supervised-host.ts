import type { KeyObject } from 'node:crypto';
import { requiredPlanningActions } from './planning-tasks.ts';
import { LocalApprovalBroker, manifestDigest, type BrokerAction, type BrokerManifest } from './broker.ts';
import { EvidenceJournal, type RunTicket } from './evidence.ts';
import type { CaseFixtures, OwnedFixture } from './fixture-ledger.ts';
import {
  featureScopeHash,
  readFeatureHint,
  type CodingPacket,
  type ManualPlan,
  type ManualReference,
} from './manual-memory.ts';
import { dispatchApproved, owners, type PhaseOutcome, type ReceiptStore, type RecoveryRoute } from './orchestrator.ts';
import { verifyCaseArtifact, type CaseArtifact, type ReviewArtifact } from './phase-artifacts.ts';
import { cleanRun, type ChangeEnvelope, type Evidence, type Phase, type RunTarget } from './policy.ts';
import type { ManualHandoff, StorySnapshot } from './ports.ts';

export type WorkerRole = (typeof owners)[Phase][number];
export interface WorkerGrant {
  identity: string;
  model: string;
  reasoning: string;
  actionIds: readonly string[];
}
interface Allocation {
  caseId: string;
  resourceId: string;
  seedAction: string;
  cleanupAction: string;
}
export interface ProtectedManualPlan {
  plan: Omit<ManualPlan, 'verification'>;
  allocations: readonly Allocation[];
  redactText(value: string): string;
}
export interface SupervisedResolvers {
  reviewedStory?(e: ChangeEnvelope): Promise<StorySnapshot>;
  // Fetch from protected storage by opaque ID. Workers cannot supply actions, keys or providers.
  draft(id: string): Promise<{ envelope: ChangeEnvelope; manifest: BrokerManifest }>;
  candidate(e: ChangeEnvelope): Promise<{ project: string; storyRevision: string; sha: string }>;
  grant(e: ChangeEnvelope, role: WorkerRole): Promise<WorkerGrant>;
  caseArtifact(e: ChangeEnvelope): Promise<CaseArtifact>;
  caseArtifactByHash(e: ChangeEnvelope, casePlanHash: string): Promise<CaseArtifact>;
  reviewArtifact(e: ChangeEnvelope): Promise<ReviewArtifact>;
  manual(e: ChangeEnvelope): Promise<ProtectedManualPlan>;
  manualReference(e: ChangeEnvelope): Promise<ManualReference>;
  // Verify tenant-scoped absence using the same approved cleanup operation.
  fixtureAbsent(e: ChangeEnvelope, receipt: string, owned: OwnedFixture, cleanupAction: string): Promise<boolean>;
  finalCandidate(e: ChangeEnvelope): Promise<{ approvedMergeSha: string; branchHead: string }>;
  mergedCandidate(
    e: ChangeEnvelope,
    receipt: string,
  ): Promise<{ parentCandidate: string; mergedSha: string; branchHead: string }>;
  diagnosis(e: ChangeEnvelope): Promise<RecoveryRoute>;
  catalog(e: ChangeEnvelope): Promise<{ project: string; target: RunTarget; requiredIds: string[] }>;
  runIdentity(e: ChangeEnvelope, receipt: string): Promise<{ runId: string; attempt: number }>;
  signedCompletion(
    e: ChangeEnvelope,
    ticket: RunTicket,
  ): Promise<{ evidence: Evidence; report: Uint8Array; signature: Uint8Array }>;
  // Return only a sanitized result previously captured by the trusted adapter for this exact effect.
  filteredResult?(e: ChangeEnvelope, receipt: string, action: BrokerAction): Promise<unknown>;
}
export interface WorkerTask {
  role: WorkerRole;
  mode: 'phase' | 'feature-map' | 'manual-case';
  identity: string;
  model: string;
  reasoning: string;
  project: string;
  phase: Phase;
  revision: string;
  sha: string;
  caseId?: string;
  feature?: string;
  automationIds?: readonly string[];
  actionIds: readonly string[];
  ticket?: RunTicket;
  requestHash?: string;
  receipt?: string;
}
export type WorkerReply = { outcome: PhaseOutcome; observation?: ManualHandoff };
export interface SupervisedHostOptions {
  broker: LocalApprovalBroker;
  evidence: EvidenceJournal;
  ownerKey: KeyObject;
  profiles: { orchestrator: { model: string; reasoning: string }; maximal: { model: string; reasoning: 'max' } };
  resolvers: SupervisedResolvers;
  // The trusted transport pins the assigned model, identity and grants in a separate worker sandbox.
  worker(task: Readonly<WorkerTask>, invoke: (actionId: string) => Promise<unknown>): Promise<WorkerReply>;
  // Serialize release verification and effect with competing run registration for this protected target.
  withTargetLock<T>(envelope: ChangeEnvelope, work: () => Promise<T>): Promise<T>;
  now?: () => Date;
}

function checkOutcome(value: unknown): asserts value is PhaseOutcome {
  if (!['accepted', 'failed', 'product-defect', 'needs-clarification'].includes(value as string))
    throw new Error('Invalid worker outcome');
}

export function createSupervisedHost(options: SupervisedHostOptions) {
  const { broker, evidence, resolvers } = options;
  async function prepare(draftId: string) {
    const draft = structuredClone(await resolvers.draft(draftId));
    if (
      draft.envelope.phase === 'review' ||
      ['pull-request', 'local', 'ci', 'health', 'merge'].includes(draft.envelope.phase)
    ) {
      const plan = broker.casePlanAnchor(draft.manifest.stream);
      if (draft.manifest.casePlanHash !== undefined && draft.manifest.casePlanHash !== plan.casePlanHash)
        throw new Error('Case plan changed');
      draft.manifest.casePlanHash = plan.casePlanHash;
      if (draft.envelope.phase !== 'review') {
        const review = broker.reviewAnchor(draft.manifest.stream);
        if (draft.manifest.reviewReceipt !== undefined && draft.manifest.reviewReceipt !== review.receipt)
          throw new Error('Review changed');
        draft.manifest.reviewReceipt = review.receipt;
      }
    }
    draft.envelope.scopeSha256 = manifestDigest(draft.manifest);
    const teamApproval = broker.teamApprovalRequest(draft.envelope, draft.manifest);
    return { ...draft, teamApproval };
  }
  return Object.freeze({
    prepare,
    async apply(draftId: string, ownerSignature?: Buffer, expectedPacket?: string) {
      const draft = await prepare(draftId);
      const e = Object.freeze(draft.envelope);
      const manifest = draft.manifest;
      const actions = new Map(manifest.actions.map((action) => [action.id, Object.freeze(action)]));
      let manual: ProtectedManualPlan | undefined;
      let featureMapped = false;
      const { receipt, signature, verificationKey } = broker.registerDecision(
        e,
        manifest,
        ownerSignature,
        expectedPacket,
      );
      if (!draft.teamApproval && !verificationKey.equals(options.ownerKey))
        throw new Error('Solo host and broker identities differ');
      const now = () => options.now?.() ?? new Date();

      async function candidate() {
        const current = await resolvers.candidate(e);
        if (
          current.project !== e.project ||
          current.storyRevision !== e.storyRevision ||
          current.sha !== e.candidateSha
        ) {
          throw new Error('Protected candidate differs from the approved draft');
        }
        if (e.phase.startsWith('final-') || e.phase === 'deploy') {
          const final = await resolvers.finalCandidate(e);
          if (final.approvedMergeSha !== e.candidateSha || final.branchHead !== e.candidateSha)
            throw new Error('Final candidate changed');
        }
      }
      async function catalog() {
        const value = await resolvers.catalog(e);
        if (value.project !== e.project || value.target.sha !== e.candidateSha)
          throw new Error('Protected release target mismatch');
        return value;
      }
      function epoch(target: RunTarget) {
        if (!e.phase.startsWith('final-') && e.phase !== 'deploy') return undefined;
        const anchor = broker.mergeAnchor(manifest.stream);
        if (anchor.project !== e.project || anchor.mergedSha !== target.sha)
          throw new Error('Final target differs from the completed merge');
        evidence.anchorMerge(manifest.stream, anchor.project, target.repo, anchor.mergedSha, anchor.receipt);
        return anchor.receipt;
      }
      async function proof() {
        const c = await catalog();
        return evidence.verifiedReleaseInputs(c.project, c.target, c.requiredIds, epoch(c.target));
      }
      async function protectEffect() {
        await candidate();
        if (e.phase === 'merge' || e.phase === 'deploy') await proof();
      }
      async function manualPlan(): Promise<ManualPlan> {
        manual = await resolvers.manual(e);
        if (!manual || typeof manual.redactText !== 'function' || !Array.isArray(manual.allocations))
          throw new Error('Verified fixture configuration required');
        const { plan, allocations, redactText } = manual;
        if (e.phase === 'explore') {
          const scope = plan.scope;
          const expected = scope.memory === undefined ? undefined : featureScopeHash(scope);
          if (manifest.featureScopeHash !== expected) throw new Error('Feature scope differs from signed manifest');
          if (scope.memory) {
            const story = await resolvers.reviewedStory?.(e);
            const team = draft.teamApproval;
            if (
              !story ||
              story.feature !== scope.feature ||
              (team && (team.tenant !== scope.memory.tenant || team.environment !== scope.environment)) ||
              (['project', 'provider', 'key', 'revision'] as const).some((k) => story.ref[k] !== scope.story[k])
            )
              throw new Error('Feature differs from reviewed source or deployment');
          }
        }
        const anchor = broker.casePlanAnchor(manifest.stream);
        if (
          anchor.project !== e.project ||
          anchor.storyRevision !== e.storyRevision ||
          plan.scope.planHash !== anchor.casePlanHash
        ) {
          throw new Error('Manual scope differs from accepted case plan');
        }
        const accepted = await resolvers.caseArtifactByHash(e, anchor.casePlanHash);
        verifyCaseArtifact({ ...e, artifactSha256: anchor.casePlanHash }, accepted);
        if (
          plan.caseIds.length !== accepted.plan.cases.length ||
          plan.caseIds.some((id, i) => id !== accepted.plan.cases[i]!.id)
        ) {
          throw new Error('Manual cases differ from accepted plan order');
        }
        const resources = new Map<string, Allocation>();
        const resourceIds: Record<string, string[]> = Object.create(null);
        for (const a of allocations) {
          if (
            !plan.caseIds.includes(a.caseId) ||
            resources.has(a.resourceId) ||
            !/^[A-Za-z0-9_-]{1,128}$/.test(a.resourceId)
          ) {
            throw new Error('Invalid approved fixture allocation');
          }
          if (e.phase === 'explore') {
            const seed = actions.get(a.seedAction);
            const cleanup = actions.get(a.cleanupAction);
            if (
              seed?.kind !== 'seed' ||
              cleanup?.kind !== 'cleanup' ||
              seed.resource !== a.resourceId ||
              cleanup.resource !== a.resourceId ||
              seed.destination !== cleanup.destination
            )
              throw new Error('Fixture actions differ from signed scope');
          }
          resources.set(a.resourceId, a);
          (resourceIds[a.caseId] ??= []).push(a.resourceId);
        }
        function allocation(owned: OwnedFixture) {
          const a = resources.get(owned.resourceId);
          if (!a || e.phase !== 'explore') throw new Error('Fixture outside approved exploration');
          return a;
        }
        return {
          ...plan,
          automationIds: accepted.plan.cases.filter((c) => c.automationScore >= 80).map((c) => c.id),
          verification: {
            seededCases: Object.keys(resourceIds),
            resourceIds,
            redactText,
            fixtures: {
              async createOwned(owned) {
                const a = allocation(owned);
                await protectEffect();
                await broker.invoke(receipt, a.seedAction);
              },
              async retireOwned(owned) {
                await broker.invoke(receipt, allocation(owned).cleanupAction);
              },
              async isAbsent(owned) {
                return resolvers.fixtureAbsent(e, receipt, owned, allocation(owned).cleanupAction);
              },
            },
          },
        };
      }
      const store: ReceiptStore = {
        claim: (envelope, key) => broker.claim(envelope, key),
        finish: (...args) => broker.finish(...args),
        reconcile: (key) => broker.reconcile(key),
        verifiedReleaseInputs: proof,
        caseArtifact: (envelope) => resolvers.caseArtifact(envelope),
        async reviewArtifact(envelope) {
          const [artifact, author, reviewer] = await Promise.all([
            resolvers.reviewArtifact(envelope),
            resolvers.grant(envelope, 'coder'),
            resolvers.grant(envelope, 'reviewer'),
          ]);
          if (artifact.trustedReviewer !== reviewer.identity || artifact.author !== author.identity)
            throw new Error('Review identity mismatch');
          return artifact;
        },
        manualPlan,
        manualReferenceForAuthor: (envelope) => resolvers.manualReference(envelope),
        mergedCandidate: (envelope, key) => resolvers.mergedCandidate(envelope, key),
        currentFinalCandidate: (envelope) => resolvers.finalCandidate(envelope),
        diagnosisRoute: (envelope) => resolvers.diagnosis(envelope),
      };

      async function run(
        role: WorkerRole,
        mode: WorkerTask['mode'],
        context: {
          caseId?: string;
          fixtures?: CaseFixtures;
          packet?: CodingPacket;
          ticket?: RunTicket;
        } = {},
      ) {
        const grant = await resolvers.grant(e, role);
        const profile =
          role === 'orchestrator'
            ? options.profiles.orchestrator
            : ['coder', 'reviewer'].includes(role)
              ? options.profiles.maximal
              : undefined;
        if (
          !grant.identity?.trim() ||
          !grant.model?.trim() ||
          !grant.reasoning?.trim() ||
          (profile && (grant.model !== profile.model || grant.reasoning !== profile.reasoning)) ||
          !Array.isArray(grant.actionIds) ||
          new Set(grant.actionIds).size !== grant.actionIds.length ||
          grant.actionIds.some((id) => !actions.has(id))
        )
          throw new Error('Untrusted worker grant or model profile');
        const allowed = new Set(grant.actionIds);
        const requiredReads = new Set(
          manifest.actions.filter((a) => a.tool === 'feature.read' && !a.optional).map((a) => a.id),
        );
        async function currentGrant(id: string) {
          const current = await resolvers.grant(e, role);
          if (
            current.identity !== grant.identity ||
            current.model !== grant.model ||
            current.reasoning !== grant.reasoning ||
            !current.actionIds.includes(id)
          )
            throw new Error('Worker grant changed');
        }
        let active = true;
        let pending: Promise<unknown> | undefined;
        const task = Object.freeze({
          role,
          mode,
          identity: grant.identity,
          model: grant.model,
          reasoning: grant.reasoning,
          project: e.project,
          phase: e.phase,
          revision: e.storyRevision,
          sha: e.candidateSha,
          ...(role === 'reviewer' ? { requestHash: e.artifactSha256, receipt } : {}),
          caseId: context.caseId,
          ...(mode === 'feature-map' ? { feature: manual?.plan.scope.feature } : {}),
          ...(context.packet ? { automationIds: Object.freeze([...context.packet.caseIds]) } : {}),
          ticket: context.ticket ? structuredClone(context.ticket) : undefined,
          actionIds: Object.freeze([...allowed]),
        });
        function checkResultGrant() {
          broker.assertTeamAuthorization(receipt);
          const status = broker.status(receipt);
          if (!active || status.state !== 'active' || status.revoked || now().getTime() >= Date.parse(e.expiresAt))
            throw new Error('Worker result grant expired');
        }
        const invoke = async (id: string) => {
          const action = actions.get(id);
          if (!active || !allowed.has(id) || !action || action.kind === 'cleanup')
            throw new Error('Action outside worker assignment');
          if (
            action.tool === 'feature.read' &&
            (role !== 'feature-expert' || mode !== 'feature-map' || !manual || !manifest.featureScopeHash)
          )
            throw new Error('Feature read outside approved mapping');
          if (action.tool === 'feature.read') allowed.delete(id);
          if (action.tool === 'manual.read-case' && (role !== 'coder' || !context.packet))
            throw new Error('Case read outside approved authoring');
          if (action.tool === 'qa.task.ensure') throw new Error('Only the host provisions reviewed QA tasks');
          await currentGrant(id);
          await protectEffect();
          if (!active) throw new Error('Worker assignment ended');
          if (action.kind === 'seed') {
            const a = manual?.allocations.find((x) => x.seedAction === id && x.caseId === context.caseId);
            if (role !== 'manual-tester' || !a || !context.fixtures) throw new Error('Seed outside approved case');
            const allocated = await context.fixtures.seed(a.resourceId);
            broker.assertTeamAuthorization(receipt);
            return allocated;
          }
          if (
            action.tool === 'manual.read-case' &&
            !context.packet?.caseIds.includes(JSON.parse(action.argsJson).caseId)
          )
            throw new Error('Case is outside the approved automation selection');
          await broker.invoke(receipt, id);
          await currentGrant(id);
          checkResultGrant();
          if (action.tool === 'feature.read') {
            const args = JSON.parse(action.argsJson);
            const source = () =>
              broker.featureReference(e.project, manifest.featureScopeHash!, args.receipt, args.indexHash);
            const hint = await readFeatureHint(manual!.plan, source(), args.caseId, manual!.redactText);
            await currentGrant(id);
            await candidate();
            checkResultGrant();
            source();
            requiredReads.delete(id);
            return hint;
          }
          if (action.tool === 'manual.read-case') {
            const { caseId } = JSON.parse(action.argsJson);
            if (role !== 'coder' || !context.packet || typeof caseId !== 'string')
              throw new Error('Case read outside approved authoring');
            const record = await context.packet.readCase(caseId);
            broker.assertTeamAuthorization(receipt);
            return record;
          }
          const filtered = structuredClone(await resolvers.filteredResult?.(e, receipt, action));
          broker.assertTeamAuthorization(receipt);
          return filtered;
        };
        try {
          broker.assertTeamAuthorization(receipt);
          const result = await options.worker(task, (id) => {
            if (pending) return Promise.reject(new Error('Wait for the current worker action to complete'));
            // Capture the classification before invoke consumes this one-use grant.
            const featureRead = mode === 'feature-map' && allowed.has(id) && actions.get(id)?.tool === 'feature.read';
            const effect = invoke(id).catch((error: unknown) => {
              // Filesystem and redactor failures can contain private paths, IDs or observation text.
              if (featureRead) throw new Error('Feature evidence unavailable');
              throw error;
            });
            pending = effect;
            effect.then(
              () => {
                pending = undefined;
              },
              () => {
                pending = undefined;
              },
            );
            return effect;
          });
          if (pending) throw new Error('Worker returned with an outstanding action');
          if (mode === 'feature-map' && result?.outcome === 'accepted' && requiredReads.size)
            throw new Error('Required feature evidence was not delivered');
          checkOutcome(result?.outcome);
          return result;
        } finally {
          active = false;
          if (pending) await pending.catch(() => undefined);
        }
      }

      const work = async () => {
        await candidate();
        const privileged = e.phase === 'merge' ? 'merge.apply' : e.phase === 'deploy' ? 'release.apply' : undefined;
        if (
          privileged &&
          manifest.actions.filter((a) => a.tool === privileged && a.kind === 'ordinary' && !a.optional).length !== 1
        ) {
          throw new Error('A single required release operation must be present in the signed manifest');
        }
        return dispatchApproved(
          e,
          signature,
          verificationKey,
          store,
          {
            async applyExact(_key, _envelope, roles, packet) {
              if (roles.length !== 1) throw new Error('Expected one worker identity');
              const role = roles[0]!;
              if (packet && !packet.caseIds.length) return 'manual-complete';
              const lane =
                e.phase === 'local' || e.phase === 'final-local'
                  ? 'local'
                  : e.phase === 'ci' || e.phase === 'final-ci'
                    ? 'ci'
                    : undefined;
              if (!lane) {
                const { outcome } = await run(role, 'phase', { packet });
                if (e.phase === 'intake' && outcome === 'accepted') {
                  const story = await resolvers.reviewedStory?.(e);
                  if (!story || story.ref.project !== e.project)
                    throw new Error('Reviewed story required for QA planning');
                  const tasks = requiredPlanningActions(manifest.actions, story, e.storyRevision);
                  for (const action of tasks) {
                    await protectEffect();
                    await broker.invoke(receipt, action.id);
                  }
                }
                return outcome;
              }
              const c = await catalog();
              const provider = await resolvers.runIdentity(e, receipt);
              const ticket = evidence.registerRun(
                c.project,
                c.target,
                c.requiredIds,
                lane,
                provider.runId,
                provider.attempt,
                epoch(c.target),
              );
              // A lost response or interrupted worker leaves the pre-registered ticket blocking.
              const reply = await run(role, 'phase', { ticket });
              const completion = await resolvers.signedCompletion(e, ticket);
              evidence.recordRun(ticket, completion.evidence, completion.report, completion.signature);
              return cleanRun(c.target, c.requiredIds, completion.evidence) ? reply.outcome : 'failed';
            },
            async observeCase(_key, _envelope, caseId, fixtures) {
              if (!fixtures) throw new Error('Verified fixture mode required');
              if (!featureMapped) {
                const map = await run('feature-expert', 'feature-map');
                if (map.outcome !== 'accepted') throw new Error('Feature mapping incomplete');
                featureMapped = true;
              }
              const reply = await run('manual-tester', 'manual-case', { caseId, fixtures });
              if (!reply.observation || (reply.outcome !== 'accepted' && reply.observation.outcome === 'passed')) {
                throw new Error('Missing or inconsistent manual observation');
              }
              return reply.observation;
            },
          },
          now(),
        );
      };
      return options.withTargetLock(e, work);
    },
  });
}
