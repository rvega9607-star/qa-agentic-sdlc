import { createHash, verify, type KeyObject } from 'node:crypto';
import { assessCase, type CaseDesign } from './case-assessment.ts';

export const phases = [
  'foundation',
  'intake',
  'cases',
  'explore',
  'author',
  'review',
  'pull-request',
  'local',
  'ci',
  'diagnose',
  'health',
  'merge',
  'final-local',
  'final-ci',
  'final-health',
  'deploy',
  'observe',
  'learn',
] as const;
export type Phase = (typeof phases)[number];

export interface ChangeEnvelope {
  project: string;
  storyRevision: string;
  phase: Phase;
  artifactSha256: string;
  candidateSha: string;
  previousReceipt: string;
  scopeSha256: string;
  ownerId: string;
  expiresAt: string;
  nonce: string;
}

// The broker constructs expected fields from trusted state. A model supplies neither
// the public key nor the expected envelope. The signature covers exactly these fields.
export function approvalBytes(e: ChangeEnvelope) {
  return Buffer.from(
    JSON.stringify([
      1,
      e.project,
      e.storyRevision,
      e.phase,
      e.artifactSha256,
      e.candidateSha,
      e.previousReceipt,
      e.scopeSha256,
      e.ownerId,
      e.expiresAt,
      e.nonce,
    ]),
  );
}

export function digest(bytes: string | Uint8Array) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function checkDecision(expected: ChangeEnvelope, signature: Buffer, trustedOwnerKey: KeyObject, now: Date) {
  const hash = /^[a-f0-9]{64}$/;
  if (
    !expected.project.trim() ||
    !expected.storyRevision.trim() ||
    !expected.ownerId.trim() ||
    !phases.includes(expected.phase) ||
    !hash.test(expected.artifactSha256) ||
    !hash.test(expected.scopeSha256) ||
    !/^[a-f0-9]{40}([a-f0-9]{24})?$/.test(expected.candidateSha) ||
    !(
      hash.test(expected.previousReceipt) ||
      (expected.phase === 'foundation' && expected.previousReceipt === 'GENESIS')
    ) ||
    !/^[a-zA-Z0-9_-]{16,128}$/.test(expected.nonce)
  )
    throw new Error('Invalid approval scope');
  const expiry = Date.parse(expected.expiresAt);
  if (!Number.isFinite(now.getTime()) || !Number.isFinite(expiry) || now.getTime() >= expiry)
    throw new Error('Expired decision');
  if (
    trustedOwnerKey.type !== 'public' ||
    trustedOwnerKey.asymmetricKeyType !== 'ed25519' ||
    !verify(null, approvalBytes(expected), trustedOwnerKey, signature)
  )
    throw new Error('Owner signature required');
  return digest(approvalBytes(expected));
}

export interface TestCase {
  design: CaseDesign;
  automationScore: number;
  id: string;
  kind: 'functional' | 'e2e';
  criteria: string[];
  intentKey: string;
  expected: string;
}
export interface StoryPlan {
  criteria: string[];
  requested: number;
  cases: TestCase[];
}
function unique(values: string[]) {
  return new Set(values).size === values.length;
}

export function validatePlan(plan: StoryPlan) {
  const { cases, requested, criteria } = plan;
  if (!Number.isInteger(requested) || requested < 1 || requested > 6) throw new Error('Choose 1–6 functional cases');
  if (!criteria.length || criteria.some((id) => !id.trim()) || !unique(criteria)) throw new Error('Invalid criteria');
  if (
    cases.filter((c) => c.kind === 'functional').length !== requested ||
    cases.filter((c) => c.kind === 'e2e').length !== 1 ||
    cases.length !== requested + 1
  )
    throw new Error('Count mismatch');
  for (const c of cases) {
    if (assessCase(c.design).score !== c.automationScore) throw new Error('Case automation score differs from design');
    if (
      !c.id.trim() ||
      !c.intentKey.trim() ||
      !c.expected.trim() ||
      !c.criteria.length ||
      !unique(c.criteria) ||
      c.criteria.some((id) => !criteria.includes(id))
    )
      throw new Error('Incomplete trace');
  }
  if (
    !unique(cases.map((c) => c.id.trim().toLowerCase())) ||
    !unique(cases.map((c) => c.intentKey.trim().toLowerCase()))
  )
    throw new Error('Duplicate ID or intent');
  const covered = new Set(cases.flatMap((c) => c.criteria));
  if (criteria.some((id) => !covered.has(id))) throw new Error('Uncovered acceptance criterion');
}

export interface RunTarget {
  repo: string;
  sha: string;
  buildDigest: string;
  environment: string;
  selectionHash: string;
  configHash: string;
  toolchainHash: string;
}
export interface Evidence {
  lane: 'local' | 'ci';
  target: RunTarget;
  complete: boolean;
  qualityPassed: boolean;
  cleanupPassed: boolean;
  reportPassed: boolean;
  results: { id: string; status: 'passed' | 'failed' | 'skipped' | 'flaky'; attempts: number }[];
}

export const runTargetFields = Object.freeze([
  'repo',
  'sha',
  'buildDigest',
  'environment',
  'selectionHash',
  'configHash',
  'toolchainHash',
] as const);

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function nonblank(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}
function exactFields(value: Record<string, unknown>, fields: readonly string[]) {
  return Object.keys(value).length === fields.length && fields.every((field) => Object.hasOwn(value, field));
}
export function validRunTarget(value: unknown): value is RunTarget {
  if (
    !record(value) ||
    !exactFields(value, runTargetFields) ||
    !nonblank(value.repo) ||
    !nonblank(value.environment) ||
    typeof value.sha !== 'string' ||
    !/^[a-f0-9]{40}([a-f0-9]{24})?$/.test(value.sha)
  )
    return false;
  return ['buildDigest', 'selectionHash', 'configHash', 'toolchainHash'].every(
    (key) => typeof value[key] === 'string' && /^[a-f0-9]{64}$/.test(value[key]),
  );
}
export function validSelection(target: RunTarget, ids: unknown): ids is string[] {
  if (!validRunTarget(target) || !Array.isArray(ids) || !ids.length || !Array.from(ids).every(nonblank) || !unique(ids))
    return false;
  return target.selectionHash === digest(JSON.stringify([...ids].sort()));
}
export function validRunEvidence(value: unknown): value is Evidence {
  if (
    !record(value) ||
    !exactFields(value, ['lane', 'target', 'complete', 'qualityPassed', 'cleanupPassed', 'reportPassed', 'results']) ||
    !['local', 'ci'].some((lane) => lane === value.lane) ||
    !validRunTarget(value.target) ||
    ![value.complete, value.qualityPassed, value.cleanupPassed, value.reportPassed].every(
      (v) => typeof v === 'boolean',
    ) ||
    !Array.isArray(value.results)
  )
    return false;
  return Array.from(value.results).every(
    (row) =>
      record(row) &&
      exactFields(row, ['id', 'status', 'attempts']) &&
      nonblank(row.id) &&
      ['passed', 'failed', 'skipped', 'flaky'].some((status) => status === row.status) &&
      typeof row.attempts === 'number' &&
      Number.isSafeInteger(row.attempts) &&
      row.attempts >= 0,
  );
}
export function cleanRun(target: RunTarget, requiredIds: string[], run: Evidence) {
  return (
    validSelection(target, requiredIds) &&
    validRunEvidence(run) &&
    runTargetFields.every((key) => run.target[key] === target[key]) &&
    run.complete &&
    run.qualityPassed &&
    run.cleanupPassed &&
    run.reportPassed &&
    run.results.length === requiredIds.length &&
    unique(run.results.map((r) => r.id)) &&
    run.results.every((r) => requiredIds.includes(r.id) && r.status === 'passed' && r.attempts === 1)
  );
}
export function releaseEligible(target: RunTarget, requiredIds: string[], local: Evidence, ci: Evidence) {
  return (
    cleanRun(target, requiredIds, local) &&
    cleanRun(target, requiredIds, ci) &&
    local.lane === 'local' &&
    ci.lane === 'ci'
  );
}
