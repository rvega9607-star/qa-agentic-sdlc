import {
  checkDecision,
  releaseEligible,
  type ChangeEnvelope,
  type Evidence,
  type Phase,
  type RunTarget,
} from './policy.ts';
import type { KeyObject } from 'node:crypto';
import {
  collectManualRun,
  openCodingPacket,
  type CodingPacket,
  type ManualPlan,
  type ManualReference,
} from './manual-memory.ts';
import type { ManualHandoff } from './ports.ts';
import type { CaseFixtures } from './fixture-ledger.ts';
import { phaseIncident, type LearningIncident } from './learning.ts';
import { verifyCaseArtifact, verifyReviewArtifact, type CaseArtifact, type ReviewArtifact } from './phase-artifacts.ts';

type Agent =
  | 'orchestrator'
  | 'spec-validator'
  | 'case-designer'
  | 'feature-expert'
  | 'manual-tester'
  | 'coder'
  | 'reviewer'
  | 'pr-steward'
  | 'runner'
  | 'diagnostician'
  | 'pipeline-health'
  | 'release'
  | 'learner';

export const owners: Record<Phase, readonly Agent[]> = {
  foundation: ['orchestrator'],
  intake: ['spec-validator'],
  cases: ['case-designer'],
  explore: ['feature-expert', 'manual-tester'],
  author: ['coder'],
  review: ['reviewer'],
  'pull-request': ['pr-steward'],
  local: ['runner'],
  ci: ['runner'],
  diagnose: ['diagnostician'],
  health: ['pipeline-health'],
  merge: ['release'],
  'final-local': ['runner'],
  'final-ci': ['runner'],
  'final-health': ['pipeline-health'],
  deploy: ['release'],
  observe: ['release'],
  learn: ['learner'],
};

export type PhaseOutcome = 'accepted' | 'product-defect' | 'failed' | 'needs-clarification' | 'manual-complete';
export type Next = Phase | 'blocked' | 'closed';
export type RecoveryRoute = 'author' | 'intake' | 'explore' | 'local' | 'ci' | 'final-local' | 'blocked';
export function nextPhase(current: Phase, outcome: PhaseOutcome): Next {
  if (outcome === 'manual-complete') return current === 'author' ? 'closed' : 'blocked';
  if (outcome === 'needs-clarification' || outcome === 'product-defect') return 'blocked';
  if (outcome === 'failed') {
    if (current === 'review') return 'author';
    if (['explore', 'local', 'ci', 'health', 'observe', 'final-local', 'final-ci', 'final-health'].includes(current))
      return 'diagnose';
    return 'blocked';
  }
  if (outcome !== 'accepted') return 'blocked';
  const next: Record<Phase, Next> = {
    foundation: 'intake',
    intake: 'cases',
    cases: 'explore',
    explore: 'author',
    author: 'review',
    review: 'pull-request',
    'pull-request': 'local',
    local: 'ci',
    ci: 'health',
    diagnose: 'blocked',
    health: 'merge',
    merge: 'final-local',
    'final-local': 'final-ci',
    'final-ci': 'final-health',
    'final-health': 'deploy',
    deploy: 'observe',
    observe: 'learn',
    learn: 'closed',
  };
  return next[current];
}

// Implement this port in a trusted transaction store outside the agent worktree.
// A claim consumes the nonce and performs compare-and-set on the authoritative
// phase, artifact and parent receipt. Only a winning transaction may dispatch.
export interface ReceiptStore {
  claim(envelope: ChangeEnvelope, receipt: string): Promise<'claimed' | 'conflict'>;
  finish(
    receipt: string,
    outcome: PhaseOutcome,
    next: Next,
    manual?: ManualReference,
    details?: { incident?: LearningIncident; nextCandidateSha?: string; reviewVerdictSha256?: string },
  ): Promise<void>;
  reconcile(receipt: string): Promise<void>;
  // Resolve both values from approved manifests in protected storage.
  manualPlan?(envelope: ChangeEnvelope): Promise<ManualPlan>;
  manualReferenceForAuthor?(envelope: ChangeEnvelope): Promise<ManualReference>;
  caseArtifact?(envelope: ChangeEnvelope): Promise<CaseArtifact>;
  reviewArtifact?(envelope: ChangeEnvelope): Promise<ReviewArtifact>;
  // The protected host resolves the provider merge result and the current protected branch head.
  mergedCandidate?(
    envelope: ChangeEnvelope,
    receipt: string,
  ): Promise<{ parentCandidate: string; mergedSha: string; branchHead: string }>;
  currentFinalCandidate?(envelope: ChangeEnvelope): Promise<{ approvedMergeSha: string; branchHead: string }>;
  diagnosisRoute?(envelope: ChangeEnvelope): Promise<RecoveryRoute>;
  // Read verified attestations from the owner station and GitHub, and resolve
  // the mandatory release catalog from protected configuration for this envelope.
  verifiedReleaseInputs?(envelope: ChangeEnvelope): Promise<{
    project: string;
    target: RunTarget;
    requiredIds: string[];
    local: Evidence;
    ci: Evidence;
  }>;
}
export interface ApprovedExecutor {
  observeCase?(
    receipt: string,
    envelope: Readonly<ChangeEnvelope>,
    caseId: string,
    fixtures?: CaseFixtures,
  ): Promise<ManualHandoff>;
  applyExact(
    receipt: string,
    envelope: Readonly<ChangeEnvelope>,
    roles: readonly Agent[],
    packet?: CodingPacket,
  ): Promise<PhaseOutcome>;
}

export async function dispatchApproved(
  envelope: ChangeEnvelope,
  signature: Buffer,
  publicKey: KeyObject,
  store: ReceiptStore,
  executor: ApprovedExecutor,
  now = new Date(),
) {
  const decision = Object.freeze({ ...envelope });
  const receipt = checkDecision(decision, signature, publicKey, now);
  if (decision.phase === 'merge' || decision.phase === 'final-health' || decision.phase === 'deploy') {
    const proof = await store.verifiedReleaseInputs?.(decision);
    if (
      !proof ||
      proof.project !== decision.project ||
      proof.target.sha !== decision.candidateSha ||
      !releaseEligible(proof.target, proof.requiredIds, proof.local, proof.ci)
    )
      throw new Error('Release evidence rejected');
  }
  if (decision.phase.startsWith('final-') || decision.phase === 'deploy') {
    const final = await store.currentFinalCandidate?.(decision);
    if (!final || final.approvedMergeSha !== decision.candidateSha || final.branchHead !== decision.candidateSha) {
      throw new Error('Final candidate superseded or unknown');
    }
  }
  if (decision.phase === 'cases') verifyCaseArtifact(decision, await store.caseArtifact?.(decision));
  if (decision.phase === 'merge' && !store.mergedCandidate) throw new Error('Trusted merge result resolver required');
  const needsManual = decision.phase === 'explore' || decision.phase === 'author';
  const plan = needsManual ? await store.manualPlan?.(decision) : undefined;
  if (
    needsManual &&
    (!plan || plan.scope.project !== decision.project || plan.scope.storyRevision !== decision.storyRevision)
  ) {
    throw new Error('Approved manual plan required');
  }
  if (decision.phase === 'explore' && !executor.observeCase) throw new Error('Manual observer required');
  const ref = decision.phase === 'author' ? await store.manualReferenceForAuthor?.(decision) : undefined;
  if (decision.phase === 'author' && !ref) throw new Error('Verified manual reference required');
  if ((await store.claim(decision, receipt)) !== 'claimed') throw new Error('Consumed or stale decision');
  try {
    let outcome: PhaseOutcome;
    let manual: ManualReference | undefined;
    if (decision.phase === 'explore' && plan && executor.observeCase) {
      const result = await collectManualRun(plan, receipt, (id, fixtures) =>
        executor.observeCase!(receipt, decision, id, fixtures),
      );
      outcome = result.outcome;
      manual = result.reference;
    } else {
      const packet = ref && plan ? await openCodingPacket(plan, ref) : undefined;
      outcome = await executor.applyExact(receipt, decision, owners[decision.phase], packet);
    }
    let next = nextPhase(decision.phase, outcome);
    let nextCandidateSha: string | undefined;
    let reviewVerdictSha256: string | undefined;
    if (outcome === 'accepted' && decision.phase === 'review') {
      try {
        reviewVerdictSha256 = verifyReviewArtifact(decision, receipt, await store.reviewArtifact?.(decision));
      } catch {
        outcome = 'failed';
        next = 'author';
      }
    }
    if (outcome === 'accepted' && decision.phase === 'diagnose') {
      const route = await store.diagnosisRoute?.(decision);
      next = route && ['author', 'intake', 'explore', 'local', 'ci', 'final-local'].includes(route) ? route : 'blocked';
    }
    if (outcome === 'accepted' && decision.phase === 'merge') {
      const result = await store.mergedCandidate!(decision, receipt);
      if (
        result.parentCandidate !== decision.candidateSha ||
        result.mergedSha !== result.branchHead ||
        !/^[a-f0-9]{40}([a-f0-9]{24})?$/.test(result.mergedSha)
      )
        throw new Error('Unconfirmed merge result');
      nextCandidateSha = result.mergedSha;
    }
    const incident = phaseIncident(
      receipt,
      decision.phase,
      next === 'blocked' && outcome === 'accepted' ? 'blocked' : outcome,
    );
    await store.finish(receipt, outcome, next, manual, { incident, nextCandidateSha, reviewVerdictSha256 });
    return { receipt, outcome, next, manual };
  } catch (error) {
    // A connector may already have applied the requested operation.
    await store.reconcile(receipt);
    throw error;
  }
}
