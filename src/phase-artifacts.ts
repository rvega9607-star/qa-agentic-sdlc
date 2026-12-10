import { verify, type KeyObject } from 'node:crypto';
import { digest, validatePlan, type ChangeEnvelope, type StoryPlan } from './policy.ts';

export interface CaseArtifact {
  plan: StoryPlan;
  sourceCriteria: readonly string[];
}

export interface ReviewVerdict {
  version: 1;
  project: string;
  storyRevision: string;
  candidateSha: string;
  storyHash: string;
  diffHash: string;
  documentationHash: string;
  reviewer: string;
  requestHash: string;
  receipt: string;
  criteria: { id: string; oracle: string; evidence: string; passed: boolean }[];
  blockingFindings: string[];
}

// The host resolves these expectations from the accepted story and the immutable Git diff.
export interface ReviewRequest {
  reviewerKey: KeyObject;
  trustedReviewer: string;
  author: string;
  authorKey: KeyObject;
  storyHash: string;
  diffHash: string;
  documentationHash: string;
  sourceCriteria: readonly string[];
}
export interface ReviewArtifact extends ReviewRequest {
  verdict: ReviewVerdict;
  signature: Buffer;
}

export function reviewRequestHash(
  e: Pick<ChangeEnvelope, 'project' | 'storyRevision' | 'candidateSha'>,
  r: ReviewRequest,
) {
  const keyId = (key: KeyObject) => digest(key.export({ type: 'spki', format: 'der' }));
  return digest(
    JSON.stringify([
      'qa/review-request/v1',
      e.project,
      e.storyRevision,
      e.candidateSha,
      r.storyHash,
      r.diffHash,
      r.documentationHash,
      r.author,
      r.trustedReviewer,
      keyId(r.authorKey),
      keyId(r.reviewerKey),
      [...r.sourceCriteria].sort(),
    ]),
  );
}

export function reviewBytes(v: ReviewVerdict) {
  return Buffer.from(
    JSON.stringify([
      v.version,
      v.project,
      v.storyRevision,
      v.candidateSha,
      v.storyHash,
      v.diffHash,
      v.documentationHash,
      v.reviewer,
      v.requestHash,
      v.receipt,
      v.criteria.map((c) => [c.id, c.oracle, c.evidence, c.passed]),
      v.blockingFindings,
    ]),
  );
}

function matchCriteria(expected: readonly string[], actual: readonly string[]) {
  const ids = new Set(expected);
  return (
    ids.size > 0 &&
    ids.size === expected.length &&
    actual.length === ids.size &&
    new Set(actual).size === ids.size &&
    actual.every((id) => ids.has(id))
  );
}

export function verifyCaseArtifact(envelope: ChangeEnvelope, artifact?: CaseArtifact) {
  if (
    !artifact ||
    digest(JSON.stringify(artifact.plan)) !== envelope.artifactSha256 ||
    !matchCriteria(artifact.sourceCriteria, artifact.plan.criteria)
  )
    throw new Error('Approved case plan required');
  validatePlan(artifact.plan);
}

export function verifyReviewArtifact(envelope: ChangeEnvelope, receipt: string, artifact?: ReviewArtifact) {
  if (!artifact) throw new Error('Independent review required');
  const v = artifact.verdict;
  const bytes = reviewBytes(v);
  if (
    v.version !== 1 ||
    v.project !== envelope.project ||
    v.storyRevision !== envelope.storyRevision ||
    v.candidateSha !== envelope.candidateSha ||
    v.receipt !== receipt ||
    v.requestHash !== envelope.artifactSha256 ||
    reviewRequestHash(envelope, artifact) !== envelope.artifactSha256 ||
    !v.reviewer.trim() ||
    !artifact.author.trim() ||
    v.reviewer !== artifact.trustedReviewer ||
    v.reviewer === artifact.author ||
    artifact.reviewerKey.type !== 'public' ||
    artifact.authorKey.type !== 'public' ||
    artifact.reviewerKey.equals(artifact.authorKey) ||
    artifact.reviewerKey.asymmetricKeyType !== 'ed25519' ||
    !['storyHash', 'diffHash', 'documentationHash'].every((key) => {
      const field = key as 'storyHash' | 'diffHash' | 'documentationHash';
      return /^[a-f0-9]{64}$/.test(v[field]) && v[field] === artifact[field];
    }) ||
    !matchCriteria(
      artifact.sourceCriteria,
      v.criteria.map((c) => c.id),
    ) ||
    v.criteria.some((c) => c.passed !== true || !c.oracle.trim() || !c.evidence.trim()) ||
    !Array.isArray(v.blockingFindings) ||
    v.blockingFindings.length ||
    !verify(null, bytes, artifact.reviewerKey, artifact.signature)
  )
    throw new Error('Independent review rejected');
  return digest(bytes);
}
