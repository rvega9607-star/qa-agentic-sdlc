import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { digest } from './policy.ts';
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
}
export interface ManualPlan {
  workspace: string;
  scope: ManualScope;
  caseIds: string[];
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
}
export interface CodingPacket {
  reference: ManualReference;
  caseIds: string[];
  readCase(caseId: string): Promise<ManualHandoff>;
}

function requireHash(value: string) {
  if (!/^[a-f0-9]{64}$/.test(value)) throw new Error('Invalid handoff digest');
  return value;
}
function sourceKey(s: SourceRef) { return [s.provider, s.project, s.key, s.revision]; }
function scopeHash(s: ManualScope) {
  const fields = [s.project, s.storyRevision, ...sourceKey(s.story), s.feature, s.appBuild, s.environment];
  if (fields.some(v => typeof v !== 'string' || !v.trim())) throw new Error('Incomplete manual scope');
  return digest(JSON.stringify([1, ...fields, requireHash(s.planHash), requireHash(s.contextHash)]));
}
function validateCases(ids: string[]) {
  if (!ids.length || new Set(ids).size !== ids.length || ids.some(v => typeof v !== 'string' || !v.trim())) {
    throw new Error('Expected distinct manual case IDs');
  }
}
function caseFile(id: string) { return 'case-' + digest(id) + '.json'; }
function location(workspace: string, scope: string, receipt: string) {
  return join(workspace, '.qa-private', 'manual', requireHash(scope), requireHash(receipt));
}
function encode(value: unknown) { return JSON.stringify(value, null, 2) + '\n'; }

// Exclusive creation of the run directory gives one collector ownership.
// Readers see complete files after a same-directory atomic rename.
async function publishOnce(path: string, content: string) {
  const temp = path + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temp, content, { flag: 'wx', mode: 0o600, flush: true });
    await rename(temp, path);
  } finally { await rm(temp, { force: true }); }
}

function validateRecord(scope: ManualScope, id: string, r: ManualHandoff) {
  if (r.caseId !== id || r.appBuild !== scope.appBuild
    || JSON.stringify(sourceKey(r.story)) !== JSON.stringify(sourceKey(scope.story))) throw new Error('Manual record scope mismatch');
  if (!['passed', 'failed', 'blocked'].includes(r.outcome) || !['verified', 'failed', 'not-needed'].includes(r.cleanup)
    || [r.expected, r.actual, r.dataRecipe].some(v => typeof v !== 'string' || !v.trim())
    || !Array.isArray(r.steps) || !Array.isArray(r.privateEvidenceIds)
    || r.privateEvidenceIds.some(v => !/^[a-zA-Z0-9_-]{1,128}$/.test(v))) throw new Error('Incomplete manual evidence');
  if (r.outcome === 'passed' && !r.steps.length) throw new Error('A passing case needs observed steps');
  for (const step of r.steps) {
    if ([step.routeTemplate, step.action, step.locator, step.visibleBefore, step.visibleAfter].some(v => typeof v !== 'string' || !v.trim())) {
      throw new Error('Incomplete observed interaction');
    }
  }
}

// Project onto the handoff schema. The adapter redacts text before calling this
// API. Extra runtime properties such as headers, bodies and attachments are dropped.
function compact(r: ManualHandoff): ManualHandoff {
  const { provider, project, key, revision } = r.story;
  return { story: { provider, project, key, revision }, appBuild: r.appBuild, caseId: r.caseId,
    outcome: r.outcome, expected: r.expected, actual: r.actual, dataRecipe: r.dataRecipe,
    cleanup: r.cleanup, privateEvidenceIds: r.privateEvidenceIds,
    steps: r.steps.map(s => ({
      routeTemplate: s.routeTemplate, action: s.action, locator: s.locator, visibleBefore: s.visibleBefore, visibleAfter: s.visibleAfter,
      ...(s.request ? { request: { method: s.request.method, pathTemplate: s.request.pathTemplate, status: s.request.status } } : {}),
      ...(s.state ? { state: { field: s.state.field, evidence: s.state.evidence, reference: s.state.reference } } : {}),
    })) };
}

export async function collectManualRun(plan: ManualPlan, receipt: string,
  observeCase: (id: string) => Promise<ManualHandoff>) {
  validateCases(plan.caseIds);
  const key = scopeHash(plan.scope);
  const dir = location(plan.workspace, key, receipt);
  // One collector owns a claimed receipt. Recovery reconciles an existing run
  // with the broker instead of repeating browser or fixture side effects.
  await mkdir(join(plan.workspace, '.qa-private', 'manual', key), { recursive: true, mode: 0o700 });
  await mkdir(dir, { mode: 0o700 });
  const cases: CaseEntry[] = [];
  let outcome: 'accepted' | 'failed' | 'needs-clarification' = 'accepted';
  for (const id of plan.caseIds) {
    const observed = await observeCase(id);
    validateRecord(plan.scope, id, observed);
    const record = compact(observed);
    const body = encode(record);
    await publishOnce(join(dir, caseFile(id)), body);
    cases.push({ caseId: id, outcome: record.outcome, cleanup: record.cleanup, hash: digest(body) });
    if (record.outcome !== 'passed' || record.cleanup === 'failed') {
      outcome = record.outcome === 'blocked' ? 'needs-clarification' : 'failed';
      break;
    }
  }
  const index = encode({ version: 1, scopeHash: key, receipt, outcome, cases });
  await publishOnce(join(dir, 'index.json'), index);
  return { outcome, reference: { scopeHash: key, receipt, indexHash: digest(index) } };
}

export async function openCodingPacket(plan: ManualPlan, reference: ManualReference): Promise<CodingPacket> {
  validateCases(plan.caseIds);
  const key = scopeHash(plan.scope);
  if (reference.scopeHash !== key) throw new Error('Manual handoff is stale for this scope');
  const dir = location(plan.workspace, key, reference.receipt);
  const bytes = await readFile(join(dir, 'index.json'));
  if (digest(bytes) !== requireHash(reference.indexHash)) throw new Error('Manual index integrity check failed');
  const index = JSON.parse(bytes.toString('utf8')) as {
    version: number; scopeHash: string; receipt: string; outcome: string; cases: CaseEntry[];
  };
  if (index.version !== 1 || index.scopeHash !== key || index.receipt !== reference.receipt || index.outcome !== 'accepted'
    || !Array.isArray(index.cases) || index.cases.length !== plan.caseIds.length
    || !index.cases.every((entry, i) => entry.caseId === plan.caseIds[i] && entry.outcome === 'passed'
      && ['verified', 'not-needed'].includes(entry.cleanup))) throw new Error('Manual run is incomplete or blocked');
  const byId = new Map(index.cases.map(entry => [entry.caseId, entry]));
  return { reference: { ...reference }, caseIds: [...plan.caseIds], async readCase(id) {
    const entry = byId.get(id);
    if (!entry) throw new Error('Case is outside the approved manual plan');
    const data = await readFile(join(dir, caseFile(id)));
    if (digest(data) !== requireHash(entry.hash)) throw new Error('Manual case integrity check failed');
    const record = JSON.parse(data.toString('utf8')) as ManualHandoff;
    validateRecord(plan.scope, id, record);
    return record;
  } };
}
