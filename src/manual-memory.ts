import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { digest } from './policy.ts';
import { FixtureLedger, type CaseFixtures, type CleanupEvidence, type FixtureAdapter } from './fixture-ledger.ts';
import type { ManualHandoff, SourceRef } from './ports.ts';

export interface ManualScope {
  project: string;
  storyRevision: string;
  story: SourceRef;
  feature: string;
  appBuild: string;
  environment: string;
  planHash: string;
  contextHash: string;
  // Only verified, explicitly enrolled features can contribute reusable observations.
  memory?: { tenant: string; contractHash: string };
}
export interface ManualPlan {
  automationIds?: readonly string[];
  workspace: string;
  scope: ManualScope;
  caseIds: string[];
  // The trusted host supplies these capabilities for live runs.
  verification?: {
    seededCases: string[];
    resourceIds?: Record<string, readonly string[]>;
    fixtures: FixtureAdapter;
    redactText: (value: string) => string;
  };
}
export interface ManualReference {
  scopeHash: string;
  receipt: string;
  indexHash: string;
}
interface CaseEntry {
  caseId: string;
  outcome: ManualHandoff['outcome'];
  cleanup: ManualHandoff['cleanup'];
  hash: string;
  cleanupProofHash?: string;
}
export interface CodingPacket {
  reference: ManualReference;
  caseIds: string[];
  readCase(caseId: string): Promise<ManualHandoff>;
}

function requireHash(value: string) {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) throw new Error('Invalid handoff digest');
  return value;
}
function sourceKey(s: SourceRef) {
  return [s.provider, s.project, s.key, s.revision];
}
export function featureScopeHash(s: ManualScope) {
  if (!s.memory) throw new Error('Feature memory is disabled');
  const fields = [s.memory.tenant, s.project, s.story.provider, s.story.project, s.feature, s.appBuild, s.environment];
  if (fields.some((v) => typeof v !== 'string' || !v.trim())) throw new Error('Incomplete feature scope');
  return digest(
    JSON.stringify(['qa/feature/v1', ...fields, requireHash(s.contextHash), requireHash(s.memory.contractHash)]),
  );
}

function scopeHash(s: ManualScope) {
  const fields = [s.project, s.storyRevision, ...sourceKey(s.story), s.feature, s.appBuild, s.environment];
  if (fields.some((v) => typeof v !== 'string' || !v.trim())) throw new Error('Incomplete manual scope');
  const base = digest(JSON.stringify([1, ...fields, requireHash(s.planHash), requireHash(s.contextHash)]));
  return s.memory === undefined ? base : digest(JSON.stringify([base, featureScopeHash(s)]));
}
function validateCases(ids: string[]) {
  if (!ids.length || new Set(ids).size !== ids.length || ids.some((v) => typeof v !== 'string' || !v.trim())) {
    throw new Error('Expected distinct manual case IDs');
  }
}
function planScopeHash(plan: ManualPlan) {
  const key = scopeHash(plan.scope);
  const profile = plan.verification;
  if (profile === undefined) {
    if (plan.scope.memory) throw new Error('Feature memory requires verified fixtures');
    return key;
  }
  if (
    !profile ||
    !Array.isArray(profile.seededCases) ||
    new Set(profile.seededCases).size !== profile.seededCases.length ||
    profile.seededCases.some((id) => !plan.caseIds.includes(id)) ||
    typeof profile.redactText !== 'function' ||
    !profile.fixtures ||
    ['createOwned', 'retireOwned', 'isAbsent'].some(
      (method) => typeof profile.fixtures[method as keyof FixtureAdapter] !== 'function',
    )
  )
    throw new Error('Invalid verified manual profile');
  const seeded = [...profile.seededCases].sort();
  if (profile.resourceIds === undefined) return digest(JSON.stringify([2, key, seeded]));
  const catalog = profile.resourceIds;
  if (
    !catalog ||
    Object.keys(catalog).length !== seeded.length ||
    seeded.some((id) => !Object.hasOwn(catalog, id) || !Array.isArray(catalog[id]) || !catalog[id]!.length)
  )
    throw new Error('Invalid approved resource catalog');
  const all = seeded.flatMap((id) => [...catalog[id]!]);
  if (
    all.some((id) => typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) ||
    new Set(all).size !== all.length
  ) {
    throw new Error('Approved resource IDs must be distinct opaque IDs');
  }
  return digest(JSON.stringify([2, key, seeded.map((id) => [id, [...catalog[id]!].sort()])]));
}
function caseFile(id: string) {
  return 'case-' + digest(id) + '.json';
}
function location(workspace: string, scope: string, receipt: string) {
  return join(workspace, '.qa-private', 'manual', requireHash(scope), requireHash(receipt));
}
function encode(value: unknown) {
  return JSON.stringify(value, null, 2) + '\n';
}

// Exclusive creation of the run directory gives one collector ownership.
// Readers see complete files after a same-directory atomic rename.
async function publishOnce(path: string, content: string) {
  const temp = path + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temp, content, { flag: 'wx', mode: 0o600, flush: true });
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}

function validateRecord(scope: ManualScope, id: string, r: ManualHandoff) {
  if (
    r.caseId !== id ||
    r.appBuild !== scope.appBuild ||
    JSON.stringify(sourceKey(r.story)) !== JSON.stringify(sourceKey(scope.story))
  )
    throw new Error('Manual record scope mismatch');
  if (
    !['passed', 'failed', 'blocked'].includes(r.outcome) ||
    !['verified', 'failed', 'not-needed'].includes(r.cleanup) ||
    [r.expected, r.actual, r.dataRecipe].some((v) => typeof v !== 'string' || !v.trim()) ||
    !Array.isArray(r.steps) ||
    !Array.isArray(r.privateEvidenceIds) ||
    r.privateEvidenceIds.some((v) => !/^[a-zA-Z0-9_-]{1,128}$/.test(v))
  )
    throw new Error('Incomplete manual evidence');
  if (r.outcome === 'passed' && !r.steps.length) throw new Error('A passing case needs observed steps');
  for (const step of r.steps) {
    if (
      [step.routeTemplate, step.action, step.locator, step.visibleBefore, step.visibleAfter].some(
        (v) => typeof v !== 'string' || !v.trim(),
      )
    ) {
      throw new Error('Incomplete observed interaction');
    }
    if (
      step.request &&
      (!['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS'].includes(step.request.method) ||
        !Number.isInteger(step.request.status) ||
        step.request.status < 100 ||
        step.request.status > 599)
    ) {
      throw new Error('Invalid observed HTTP metadata');
    }
    if (step.state && !['source', 'instrumented', 'inferred'].includes(step.state.evidence))
      throw new Error('Invalid state evidence');
  }
}

// A project-specific filter covers approved tenant identifiers and product-specific data.
// The final common filters also apply to offline observations.
function cleanText(input: string, redact?: (value: string) => string) {
  if (typeof input !== 'string') throw new Error('Invalid handoff text');
  const filtered = redact ? redact(input) : input;
  if (typeof filtered !== 'string') throw new Error('Redactor returned invalid text');
  return filtered
    .replace(/\b(?:Bearer|Basic)\s+[\w.+/=-]+/gi, '[redacted]')
    .replace(/\b(?:password|api[_-]?key|access[_-]?token|refresh[_-]?token|secret)\s*[:=]\s*[^\s,;]+/gi, '[redacted]')
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[redacted]');
}

function compact(r: ManualHandoff, redact?: (value: string) => string): ManualHandoff {
  const { provider, project, key, revision } = r.story;
  const text = (value: string) => cleanText(value, redact);
  const route = (value: string) => text(value.split(/[?#]/, 1)[0]!).replace(/(https?:\/\/)[^/@\s]+@/gi, '$1');
  if ([provider, project, key, revision, r.caseId, r.appBuild, ...r.privateEvidenceIds].some((id) => text(id) !== id)) {
    throw new Error('Sensitive handoff identity must be replaced with an opaque ID');
  }
  return {
    story: { provider, project, key, revision },
    appBuild: r.appBuild,
    caseId: r.caseId,
    outcome: r.outcome,
    expected: text(r.expected),
    actual: text(r.actual),
    dataRecipe: text(r.dataRecipe),
    cleanup: r.cleanup,
    privateEvidenceIds: r.privateEvidenceIds,
    steps: r.steps.map((s) => ({
      routeTemplate: route(s.routeTemplate),
      action: text(s.action),
      locator: text(s.locator),
      visibleBefore: text(s.visibleBefore),
      visibleAfter: text(s.visibleAfter),
      ...(s.request
        ? {
            request: {
              method: text(s.request.method),
              pathTemplate: route(s.request.pathTemplate),
              status: s.request.status,
            },
          }
        : {}),
      ...(s.state
        ? { state: { field: text(s.state.field), evidence: s.state.evidence, reference: text(s.state.reference) } }
        : {}),
    })),
  };
}

export async function collectManualRun(
  plan: ManualPlan,
  receipt: string,
  observeCase: (id: string, fixtures?: CaseFixtures) => Promise<ManualHandoff>,
) {
  validateCases(plan.caseIds);
  const key = planScopeHash(plan);
  const dir = location(plan.workspace, key, receipt);
  // One collector owns a claimed receipt. Recovery reconciles an existing run
  // with the broker instead of repeating browser or fixture side effects.
  await mkdir(join(plan.workspace, '.qa-private', 'manual', key), { recursive: true, mode: 0o700 });
  await mkdir(dir, { mode: 0o700 });
  const cases: CaseEntry[] = [];
  let outcome: 'accepted' | 'failed' | 'needs-clarification' = 'accepted';
  const profile = plan.verification;
  const ledger = profile ? await FixtureLedger.open(plan.workspace, key, receipt) : undefined;
  try {
    for (const id of plan.caseIds) {
      const planned =
        profile?.resourceIds && Object.hasOwn(profile.resourceIds, id) ? profile.resourceIds[id] : undefined;
      const fixtures =
        profile && ledger
          ? ledger.beginCase(id, profile.seededCases.includes(id), profile.fixtures, planned)
          : undefined;
      let observed: ManualHandoff;
      let proof: CleanupEvidence | undefined;
      try {
        observed = await observeCase(id, fixtures);
      } finally {
        if (profile && ledger) {
          try {
            proof = await ledger.reconcileCase(id, profile.fixtures);
          } catch {
            /* Retain the leases for reconciliation and block acceptance. */
          }
        }
      }
      validateRecord(plan.scope, id, observed);
      const record = compact(observed, profile?.redactText);
      if (profile) {
        if (proof) record.cleanupEvidence = proof;
        if (
          !proof ||
          (planned && proof.allocations !== planned.length) ||
          record.cleanup !== (proof.allocations ? 'verified' : 'not-needed')
        )
          record.cleanup = 'failed';
      }
      validateRecord(plan.scope, id, record);
      const body = encode(record);
      await publishOnce(join(dir, caseFile(id)), body);
      cases.push({
        caseId: id,
        outcome: record.outcome,
        cleanup: record.cleanup,
        hash: digest(body),
        ...(proof ? { cleanupProofHash: proof.proofHash } : {}),
      });
      if (record.outcome !== 'passed' || record.cleanup === 'failed') {
        outcome = record.outcome === 'blocked' && record.cleanup !== 'failed' ? 'needs-clarification' : 'failed';
        break;
      }
    }
  } finally {
    ledger?.close();
  }
  const feature =
    plan.scope.memory && outcome === 'accepted'
      ? { hash: featureScopeHash(plan.scope), caseIds: plan.caseIds.filter((id) => plan.automationIds?.includes(id)) }
      : undefined;
  const index = encode({ version: profile ? 2 : 1, scopeHash: key, receipt, outcome, cases, feature });
  await publishOnce(join(dir, 'index.json'), index);
  return { outcome, reference: { scopeHash: key, receipt, indexHash: digest(index) } };
}

// The broker first stops the worker and verifies its bounded cleanup grant.
// This function reconciles an approved case without replaying the browser run.
export async function recoverManualFixtures(plan: ManualPlan, receipt: string, caseId: string) {
  const profile = plan.verification;
  if (!profile || !plan.caseIds.includes(caseId)) throw new Error('Verified fixture case required for recovery');
  const ledger = await FixtureLedger.open(plan.workspace, planScopeHash(plan), receipt);
  try {
    return await ledger.reconcileCase(caseId, profile.fixtures);
  } finally {
    ledger.close();
  }
}

async function openIndex(
  workspace: string,
  reference: ManualReference,
  verified: boolean,
  caseIds?: readonly string[],
) {
  const key = reference.scopeHash;
  const dir = location(workspace, key, reference.receipt);
  const bytes = await readFile(join(dir, 'index.json'));
  if (digest(bytes) !== requireHash(reference.indexHash)) throw new Error('Manual index integrity check failed');
  const index = JSON.parse(bytes.toString('utf8')) as {
    version: number;
    scopeHash: string;
    receipt: string;
    outcome: string;
    cases: CaseEntry[];
    feature?: { hash: string; caseIds: string[] };
  };
  if (
    index.version !== (verified ? 2 : 1) ||
    index.scopeHash !== key ||
    index.receipt !== reference.receipt ||
    index.outcome !== 'accepted' ||
    !Array.isArray(index.cases) ||
    !index.cases.length ||
    (caseIds && index.cases.length !== caseIds.length) ||
    !index.cases.every(
      (entry, i) =>
        (!caseIds || entry.caseId === caseIds[i]) &&
        entry.outcome === 'passed' &&
        ['verified', 'not-needed'].includes(entry.cleanup),
    )
  )
    throw new Error('Manual run is incomplete or blocked');
  if (verified) {
    const ledger = await FixtureLedger.open(workspace, key, reference.receipt, true);
    try {
      for (const entry of index.cases) {
        const proof = ledger.proof(entry.caseId);
        if (
          entry.cleanupProofHash !== proof.proofHash ||
          entry.cleanup !== (proof.allocations ? 'verified' : 'not-needed')
        ) {
          throw new Error('Manual fixture proof mismatch');
        }
      }
    } finally {
      ledger.close();
    }
  }
  async function read(entry: CaseEntry) {
    const data = await readFile(join(dir, caseFile(entry.caseId)));
    if (digest(data) !== requireHash(entry.hash)) throw new Error('Manual case integrity check failed');
    return JSON.parse(data.toString('utf8')) as ManualHandoff;
  }
  return { index, read };
}

export async function openCodingPacket(plan: ManualPlan, reference: ManualReference): Promise<CodingPacket> {
  validateCases(plan.caseIds);
  const key = planScopeHash(plan);
  if (reference.scopeHash !== key) throw new Error('Manual handoff is stale for this scope');
  const { index, read } = await openIndex(plan.workspace, reference, !!plan.verification, plan.caseIds);
  const allowed = new Set(plan.automationIds ?? plan.caseIds);
  const byId = new Map(index.cases.filter((entry) => allowed.has(entry.caseId)).map((entry) => [entry.caseId, entry]));
  return {
    reference: { ...reference },
    caseIds: [...byId.keys()],
    async readCase(id) {
      const entry = byId.get(id);
      if (!entry) throw new Error('Case is outside the approved manual plan');
      const record = await read(entry);
      validateRecord(plan.scope, id, record);
      return record;
    },
  };
}

// The host supplies a finished broker reference. A hint cannot serve as a coding packet.
export async function readFeatureHint(
  plan: Pick<ManualPlan, 'workspace' | 'scope'>,
  reference: ManualReference,
  caseId: string,
  redact: (value: string) => string,
) {
  const hash = featureScopeHash(plan.scope);
  const { index, read } = await openIndex(plan.workspace, reference, true);
  const entry = index.cases.find((c) => c.caseId === caseId);
  if (!entry || index.feature?.hash !== hash || !index.feature.caseIds.includes(caseId))
    throw new Error('Case outside approved feature memory');
  const record = await read(entry);
  if (
    record.caseId !== caseId ||
    record.appBuild !== plan.scope.appBuild ||
    record.outcome !== 'passed' ||
    record.cleanup !== entry.cleanup ||
    record.cleanupEvidence?.proofHash !== entry.cleanupProofHash
  )
    throw new Error('Feature evidence mismatch');
  // Project only observed interactions. Text remains untrusted even after redaction.
  const steps = compact(record, redact).steps.map(({ routeTemplate, action, locator, request }) => ({
    routeTemplate,
    action,
    locator,
    ...(request ? { request } : {}),
  }));
  if (!steps.length || steps.length > 64 || Buffer.byteLength(JSON.stringify(steps)) > 16384)
    throw new Error('Feature hint outside the read budget');
  return { version: 1, evidenceHash: entry.hash, steps };
}
