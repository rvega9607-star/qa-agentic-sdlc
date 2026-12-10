import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { digest, phases, type Phase } from './policy.ts';

const incidentOutcomes = [
  'failed',
  'product-defect',
  'needs-clarification',
  'blocked',
  'cancelled',
  'recovered',
  'abandoned',
] as const;
type IncidentOutcome = (typeof incidentOutcomes)[number];
export interface LearningIncident {
  readonly version: 1;
  readonly receipt: string;
  readonly phase: Phase;
  readonly outcome: IncidentOutcome;
}

const hash = /^[a-f0-9]{64}$/;
const identifier = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

export function phaseIncident(receipt: string, phase: Phase, outcome: string): LearningIncident | undefined {
  if (!hash.test(receipt) || !phases.includes(phase)) throw new Error('Invalid incident receipt or phase');
  if (outcome === 'accepted' || (phase === 'author' && outcome === 'manual-complete')) return undefined;
  const known = incidentOutcomes.find((value) => value === outcome);
  if (!known) throw new Error('Unknown incident outcome');
  return Object.freeze({ version: 1, receipt, phase, outcome: known });
}

function checkedIncident(event: LearningIncident) {
  const canonical = phaseIncident(event.receipt, event.phase, event.outcome);
  if (event.version !== 1 || !canonical) throw new Error('Invalid learning incident');
  return canonical;
}

function hasCode(error: unknown, code: string) {
  return error instanceof Error && 'code' in error && error.code === code;
}

// Directory rename publishes the complete event atomically. An existing nonempty
// receipt directory cannot be replaced by a competing publisher.
export async function recordIncident(workspace: string, event: LearningIncident): Promise<void> {
  const canonical = checkedIncident(event);
  const bytes = JSON.stringify(canonical) + '\n';
  const dir = join(workspace, '.qa-private', 'learning', 'incidents');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const target = join(dir, canonical.receipt);
  const temp = join(dir, randomUUID() + '.tmp');
  await mkdir(temp, { mode: 0o700 });
  const tempFile = join(temp, 'event.json');
  async function cleanTemporaryEvent() {
    await rm(tempFile, { force: true });
    try {
      await rmdir(temp);
    } catch (error) {
      if (!hasCode(error, 'ENOENT')) throw error;
    }
  }
  try {
    await writeFile(tempFile, bytes, { flag: 'wx', mode: 0o600, flush: true });
    try {
      await rename(temp, target);
    } catch (error) {
      if (!['EEXIST', 'EPERM', 'EACCES', 'ENOTEMPTY'].some((code) => hasCode(error, code))) throw error;
      const prior = await readFile(join(target, 'event.json'), 'utf8').catch(() => {
        throw error;
      });
      if (prior !== bytes) throw new Error('Conflicting learning incident for receipt');
    }
  } catch (publicationError) {
    try {
      await cleanTemporaryEvent();
    } catch (cleanupError) {
      throw new AggregateError([publicationError, cleanupError], 'Incident publication and cleanup failed');
    }
    throw publicationError;
  }
  await cleanTemporaryEvent();
}

export async function readIncidents(workspace: string): Promise<LearningIncident[]> {
  const dir = join(workspace, '.qa-private', 'learning', 'incidents');
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return [];
    throw error;
  }
  const events: LearningIncident[] = [];
  for (const name of names.filter((file) => hash.test(file)).sort()) {
    const event = checkedIncident(JSON.parse(await readFile(join(dir, name, 'event.json'), 'utf8')));
    if (name !== event.receipt) throw new Error('Incident directory and receipt differ');
    events.push(event);
  }
  return events;
}

type Arm = 'baseline' | 'candidate';
type Decision = 'accept' | 'block';
export interface SkillContract {
  name: string;
  version: string;
  skillDigest: string;
  modelConfigDigest: string;
  inputContract: string;
  outputContract: string;
  stopCondition: string;
  tools: string[];
  roles: string[];
}
export interface EvaluationPlan {
  version: 1;
  mode: 'demo' | 'measured';
  repetitions: number;
  trainingHashes: string[];
  heldOut: { id: string; sourceHash: string; expected: Decision }[];
  baseline: SkillContract;
  candidate: SkillContract;
  limits: { maxEscapes: number; maxFalseBlocks: number; minTokenSavingsPercent: number };
}
export interface Trial {
  id: string;
  planHash: string;
  arm: Arm;
  caseId: string;
  repetition: number;
  decision: Decision;
  unintendedFirstRunFailures: number;
  duplicateBehaviors: number;
  ownerCorrections: number;
  usage: { role: string; inputTokens: number; outputTokens: number; toolCalls: number }[];
}

const arms: readonly Arm[] = ['baseline', 'candidate'];
function unique(items: string[]) {
  return new Set(items).size === items.length;
}
function nonempty(value: unknown) {
  return typeof value === 'string' && value.trim().length > 0;
}
function count(value: number) {
  return Number.isSafeInteger(value) && value >= 0;
}
function validNames(items: string[]) {
  return Array.isArray(items) && items.every((s) => typeof s === 'string' && identifier.test(s)) && unique(items);
}
function checkContract(contract: SkillContract) {
  if (
    !identifier.test(contract.name) ||
    !/^\d+\.\d+\.\d+$/.test(contract.version) ||
    !hash.test(contract.skillDigest) ||
    !hash.test(contract.modelConfigDigest) ||
    ![contract.inputContract, contract.outputContract, contract.stopCondition].every(nonempty) ||
    !validNames(contract.roles) ||
    !contract.roles.length ||
    !validNames(contract.tools)
  ) {
    throw new Error('Invalid versioned skill contract');
  }
}
export function evaluationHash(plan: EvaluationPlan) {
  if (
    plan.version !== 1 ||
    !['demo', 'measured'].includes(plan.mode) ||
    !count(plan.repetitions) ||
    plan.repetitions < 1 ||
    !Array.isArray(plan.trainingHashes) ||
    !plan.trainingHashes.every((s) => hash.test(s)) ||
    !Array.isArray(plan.heldOut) ||
    !plan.heldOut.length
  )
    throw new Error('Invalid evaluation plan');
  checkContract(plan.baseline);
  checkContract(plan.candidate);
  if (plan.baseline.skillDigest === plan.candidate.skillDigest)
    throw new Error('Candidate must have a distinct revision');
  if (
    !validNames(plan.heldOut.map((c) => c.id)) ||
    !unique(plan.heldOut.map((c) => c.sourceHash)) ||
    plan.heldOut.some((c) => !hash.test(c.sourceHash) || plan.trainingHashes.includes(c.sourceHash)) ||
    plan.heldOut.some((c) => !['accept', 'block'].includes(c.expected)) ||
    !['accept', 'block'].every((label) => plan.heldOut.some((c) => c.expected === label))
  ) {
    throw new Error('Use disjoint held-out stories, including defects and clean controls');
  }
  const limits = plan.limits;
  if (
    !count(limits.maxEscapes) ||
    !count(limits.maxFalseBlocks) ||
    !Number.isFinite(limits.minTokenSavingsPercent) ||
    limits.minTokenSavingsPercent < 0 ||
    limits.minTokenSavingsPercent > 100
  )
    throw new Error('Invalid evaluation limits');
  // The protected evaluator distributes the same frozen JSON plan to both arms.
  return digest(JSON.stringify(plan));
}

function totals() {
  return {
    trials: 0,
    correctAccepts: 0,
    escapes: 0,
    falseBlocks: 0,
    inputTokens: 0,
    outputTokens: 0,
    toolCalls: 0,
    unintendedFirstRunFailures: 0,
    duplicateBehaviors: 0,
    ownerCorrections: 0,
  };
}

export function scoreEvaluation(plan: EvaluationPlan, trials: Trial[]) {
  const planHash = evaluationHash(plan);
  const expected = new Map(plan.heldOut.map((c) => [c.id, c.expected]));
  const scores = { baseline: totals(), candidate: totals() };
  const pairs = new Set<string>();
  const ids = new Set<string>();
  for (const t of trials) {
    const answer = expected.get(t.caseId);
    if (
      !answer ||
      !arms.includes(t.arm) ||
      !identifier.test(t.id) ||
      ids.has(t.id) ||
      t.planHash !== planHash ||
      !count(t.repetition) ||
      t.repetition >= plan.repetitions ||
      !['accept', 'block'].includes(t.decision) ||
      ![t.unintendedFirstRunFailures, t.duplicateBehaviors, t.ownerCorrections].every(count)
    ) {
      throw new Error('Unexpected or repeated trial');
    }
    const key = JSON.stringify([t.arm, t.caseId, t.repetition]);
    if (pairs.has(key)) throw new Error('Repeated trial slot');
    pairs.add(key);
    ids.add(t.id);
    const roles = plan[t.arm].roles;
    if (
      !Array.isArray(t.usage) ||
      !validNames(t.usage.map((u) => u.role)) ||
      roles.length !== t.usage.length ||
      t.usage.some((u) => !roles.includes(u.role) || ![u.inputTokens, u.outputTokens, u.toolCalls].every(count))
    ) {
      throw new Error('Supply usage for every declared role');
    }
    if (plan.mode === 'measured' && !t.usage.some((u) => u.inputTokens > 0 || u.outputTokens > 0)) {
      throw new Error('Measured trial requires observed token usage');
    }
    const s = scores[t.arm];
    s.trials++;
    if (answer === 'accept' && t.decision === 'accept') s.correctAccepts++;
    if (answer === 'accept' && t.decision === 'block') s.falseBlocks++;
    if (answer === 'block' && t.decision === 'accept') s.escapes++;
    s.unintendedFirstRunFailures += t.unintendedFirstRunFailures;
    s.duplicateBehaviors += t.duplicateBehaviors;
    s.ownerCorrections += t.ownerCorrections;
    for (const u of t.usage) {
      s.inputTokens += u.inputTokens;
      s.outputTokens += u.outputTokens;
      s.toolCalls += u.toolCalls;
    }
  }
  if (pairs.size !== 2 * plan.heldOut.length * plan.repetitions) throw new Error('Incomplete matched evaluation');
  function summarize(s: ReturnType<typeof totals>) {
    const totalTokens = s.inputTokens + s.outputTokens;
    if (![...Object.values(s), totalTokens].every(count)) throw new Error('Metric exceeds supported range');
    return { ...s, totalTokens, tokensPerCorrectAccept: s.correctAccepts ? totalTokens / s.correctAccepts : null };
  }
  const baseline = summarize(scores.baseline);
  const candidate = summarize(scores.candidate);
  const b = baseline.tokensPerCorrectAccept;
  const c = candidate.tokensPerCorrectAccept;
  const savingsPercent = b && c !== null ? (1 - c / b) * 100 : null;
  const reasons: string[] = [];
  if (candidate.escapes > plan.limits.maxEscapes || candidate.escapes > baseline.escapes)
    reasons.push('escaped-defects');
  if (candidate.falseBlocks > plan.limits.maxFalseBlocks || candidate.falseBlocks > baseline.falseBlocks)
    reasons.push('false-blocks');
  for (const metric of ['unintendedFirstRunFailures', 'duplicateBehaviors', 'ownerCorrections'] as const) {
    if (candidate[metric] > baseline[metric]) reasons.push(metric);
  }
  if (savingsPercent === null || savingsPercent < plan.limits.minTokenSavingsPercent) reasons.push('token-budget');
  if (plan.mode === 'demo') reasons.push('demo-only');
  return {
    version: 1,
    planHash,
    baseline,
    candidate,
    savingsPercent,
    reasons,
    recommendation: reasons.length ? 'hold' : 'request-owner-review',
    rollbackSkillDigest: plan.baseline.skillDigest,
  };
}

export interface EvaluationTask {
  arm: Arm;
  caseId: string;
  sourceHash: string;
  repetition: number;
  planHash: string;
  skill: SkillContract;
}
type ObservedTrial = Omit<Trial, 'arm' | 'caseId' | 'repetition' | 'planHash'>;

// The host resolves the case by digest, enforces its own signed limits, and obtains
// usage from provider telemetry. The worker-facing task never receives oracle labels.
export async function runEvaluation(plan: EvaluationPlan, execute: (task: EvaluationTask) => Promise<ObservedTrial>) {
  const snapshot = structuredClone(plan);
  const planHash = evaluationHash(snapshot);
  const trials: Trial[] = [];
  for (let repetition = 0; repetition < snapshot.repetitions; repetition++) {
    for (const [index, item] of snapshot.heldOut.entries()) {
      const order = (index + repetition) % 2 === 0 ? arms : [...arms].reverse();
      for (const arm of order) {
        const task = {
          arm,
          caseId: item.id,
          sourceHash: item.sourceHash,
          repetition,
          planHash,
          skill: structuredClone(snapshot[arm]),
        };
        const row = await execute(task);
        trials.push({ ...structuredClone(row), arm, caseId: item.id, repetition, planHash });
      }
    }
  }
  return { trials, scorecard: scoreEvaluation(snapshot, trials) };
}
