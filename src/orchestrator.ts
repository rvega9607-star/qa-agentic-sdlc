import { checkDecision, releaseEligible, type ChangeEnvelope, type Evidence, type Phase, type RunTarget } from './policy.ts';
import type { KeyObject } from 'node:crypto';
import { collectManualRun, openCodingPacket, type CodingPacket, type ManualPlan, type ManualReference } from './manual-memory.ts';
import type { ManualHandoff } from './ports.ts';

type Agent = 'orchestrator' | 'spec-validator' | 'case-designer' | 'feature-expert' | 'manual-tester'
  | 'coder' | 'reviewer' | 'pr-steward' | 'runner' | 'diagnostician' | 'pipeline-health' | 'release' | 'learner';

export const owners: Record<Phase, readonly Agent[]> = {
  foundation: ['orchestrator'], intake: ['spec-validator'], cases: ['case-designer'],
  explore: ['feature-expert', 'manual-tester'], author: ['coder'], review: ['reviewer'],
  'pull-request': ['pr-steward'], local: ['runner'], ci: ['runner'], diagnose: ['diagnostician'],
  health: ['pipeline-health'], merge: ['release'], deploy: ['release'], observe: ['release'], learn: ['learner'],
};

export type PhaseOutcome = 'accepted' | 'product-defect' | 'failed' | 'needs-clarification';
export type Next = Phase | 'blocked' | 'closed';
export function nextPhase(current: Phase, outcome: PhaseOutcome): Next {
  if (outcome === 'needs-clarification' || outcome === 'product-defect') return 'blocked';
  if (outcome === 'failed') {
    if (current === 'review') return 'author';
    if (['local', 'ci', 'health', 'observe'].includes(current)) return 'diagnose';
    return 'blocked';
  }
  if (outcome !== 'accepted') return 'blocked';
  const next: Record<Phase, Next> = {
    foundation: 'intake', intake: 'cases', cases: 'explore', explore: 'author', author: 'review',
    review: 'pull-request', 'pull-request': 'local', local: 'ci', ci: 'health',
    diagnose: 'author', health: 'merge', merge: 'deploy', deploy: 'observe', observe: 'learn', learn: 'closed',
  };
  return next[current];
}

// Implement this port in a trusted transaction store outside the agent worktree.
// A claim consumes the nonce and performs compare-and-set on the authoritative
// phase, artifact and parent receipt. Only a winning transaction may dispatch.
export interface ReceiptStore {
  claim(envelope: ChangeEnvelope, receipt: string): Promise<'claimed' | 'conflict'>;
  finish(receipt: string, outcome: PhaseOutcome, next: Next, manual?: ManualReference): Promise<void>;
  reconcile(receipt: string): Promise<void>;
  // Resolve both values from approved manifests in protected storage.
  manualPlan?(envelope: ChangeEnvelope): Promise<ManualPlan>;
  manualReferenceForAuthor?(envelope: ChangeEnvelope): Promise<ManualReference>;
  // Read verified attestations from the owner station and GitHub, and resolve
  // the mandatory release catalog from protected configuration for this envelope.
  verifiedReleaseInputs?(envelope: ChangeEnvelope): Promise<{
    project: string; target: RunTarget; requiredIds: string[]; local: Evidence; ci: Evidence;
  }>;
}
export interface ApprovedExecutor {
  observeCase?(receipt: string, envelope: Readonly<ChangeEnvelope>, caseId: string): Promise<ManualHandoff>;
  applyExact(receipt: string, envelope: Readonly<ChangeEnvelope>, roles: readonly Agent[], packet?: CodingPacket): Promise<PhaseOutcome>;
}

export async function dispatchApproved(envelope: ChangeEnvelope, signature: Buffer, publicKey: KeyObject,
  store: ReceiptStore, executor: ApprovedExecutor, now = new Date()) {
  const decision = Object.freeze({ ...envelope });
  const receipt = checkDecision(decision, signature, publicKey, now);
  if (decision.phase === 'merge' || decision.phase === 'deploy') {
    const proof = await store.verifiedReleaseInputs?.(decision);
    if (!proof || proof.project !== decision.project || proof.target.sha !== decision.candidateSha
      || !releaseEligible(proof.target, proof.requiredIds, proof.local, proof.ci)) throw new Error('Release evidence rejected');
  }
  const needsManual = decision.phase === 'explore' || decision.phase === 'author';
  const plan = needsManual ? await store.manualPlan?.(decision) : undefined;
  if (needsManual && (!plan || plan.scope.project !== decision.project || plan.scope.storyRevision !== decision.storyRevision)) {
    throw new Error('Approved manual plan required');
  }
  if (decision.phase === 'explore' && !executor.observeCase) throw new Error('Manual observer required');
  const ref = decision.phase === 'author' ? await store.manualReferenceForAuthor?.(decision) : undefined;
  if (decision.phase === 'author' && !ref) throw new Error('Verified manual reference required');
  if (await store.claim(decision, receipt) !== 'claimed') throw new Error('Consumed or stale decision');
  try {
    let outcome: PhaseOutcome;
    let manual: ManualReference | undefined;
    if (decision.phase === 'explore' && plan && executor.observeCase) {
      const result = await collectManualRun(plan, receipt, id => executor.observeCase!(receipt, decision, id));
      outcome = result.outcome;
      manual = result.reference;
    } else {
      const packet = ref && plan ? await openCodingPacket(plan, ref) : undefined;
      outcome = await executor.applyExact(receipt, decision, owners[decision.phase], packet);
    }
    const next = nextPhase(decision.phase, outcome);
    await store.finish(receipt, outcome, next, manual);
    return { receipt, outcome, next, manual };
  } catch (error) {
    // A connector may already have applied the requested operation.
    await store.reconcile(receipt);
    throw error;
  }
}
