type Arm = 'baseline' | 'candidate';
type Segment = 'small' | 'medium' | 'enterprise';
type Label = 'accept' | 'block';
interface Team {
  id: string;
  segment: Segment;
  onboardingMinutes: Record<Arm, number>;
}
interface Run {
  team: string;
  segment: Segment;
  storyHash: string;
  candidateSha: string;
  selectionHash: string;
  focusedCases: number;
  e2eCases: 1;
  arm: Arm;
  oracle: Label;
  decision: Label;
  firstPassCases: number;
  recoveredFlakes: number;
  allocatedFixtures: number;
  verifiedCleanups: number;
  reviewerReworkMinutes: number;
  reviewMinutes?: number;
  timeToEvidenceMinutes: number;
  roleCostUsdMicros: Record<string, number>;
  sharedCostUsdMicros: number;
}
interface Pilot {
  version: 1;
  source: 'synthetic' | 'measured';
  minTeams: number;
  minPairs: number;
  roles: Record<Arm, string[]>;
  teams: Team[];
  runs: Run[];
}
const arms = ['baseline', 'candidate'] as const;
const segments = ['small', 'medium', 'enterprise'] as const;
const labels = ['accept', 'block'] as const;
const safeId = /^[a-z][a-z0-9_-]{0,63}$/;
const hex = /^[a-f0-9]{64}$/;

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
function listed<T extends string>(value: unknown, choices: readonly T[]): value is T {
  return typeof value === 'string' && choices.some((choice) => choice === value);
}
function keysMatch(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return object(value) && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}
function names(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((id) => typeof id === 'string' && safeId.test(id)) &&
    new Set(value).size === value.length
  );
}

function validate(input: unknown): asserts input is Pilot {
  if (
    !object(input) ||
    input.version !== 1 ||
    !listed(input.source, ['synthetic', 'measured']) ||
    !count(input.minPairs) ||
    input.minPairs < 2 ||
    !count(input.minTeams) ||
    input.minTeams < 1 ||
    !keysMatch(input.roles, arms) ||
    !names(input.roles.baseline) ||
    !names(input.roles.candidate) ||
    !Array.isArray(input.teams) ||
    !Array.isArray(input.runs)
  )
    throw new Error('Invalid pilot configuration');
  const roles = input.roles as Record<Arm, string[]>;
  const teams = new Map<string, Segment>();
  for (const team of input.teams) {
    if (object(team) && team.segment === 'smb')
      throw new Error('Classify the enrolled SMB team as small or medium before scoring');
    if (
      !object(team) ||
      typeof team.id !== 'string' ||
      !safeId.test(team.id) ||
      !listed(team.segment, segments) ||
      teams.has(team.id) ||
      !keysMatch(team.onboardingMinutes, arms) ||
      !Object.values(team.onboardingMinutes).every(count)
    )
      throw new Error('Invalid team enrollment or onboarding');
    teams.set(team.id, team.segment);
  }
  for (const row of input.runs) {
    if (
      !object(row) ||
      !listed(row.arm, arms) ||
      !listed(row.segment, segments) ||
      typeof row.team !== 'string' ||
      teams.get(row.team) !== row.segment ||
      typeof row.storyHash !== 'string' ||
      !hex.test(row.storyHash) ||
      typeof row.candidateSha !== 'string' ||
      !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(row.candidateSha) ||
      typeof row.selectionHash !== 'string' ||
      !hex.test(row.selectionHash) ||
      !count(row.focusedCases) ||
      row.focusedCases < 1 ||
      row.focusedCases > 6 ||
      row.e2eCases !== 1 ||
      !listed(row.oracle, labels) ||
      !listed(row.decision, labels) ||
      !count(row.firstPassCases) ||
      !count(row.recoveredFlakes) ||
      row.firstPassCases + row.recoveredFlakes > row.focusedCases + 1 ||
      !count(row.allocatedFixtures) ||
      !count(row.verifiedCleanups) ||
      row.verifiedCleanups > row.allocatedFixtures ||
      ![row.reviewerReworkMinutes, row.timeToEvidenceMinutes, row.sharedCostUsdMicros].every(count) ||
      (row.reviewMinutes !== undefined &&
        (!count(row.reviewMinutes) || row.reviewMinutes < (row.reviewerReworkMinutes as number))) ||
      !keysMatch(row.roleCostUsdMicros, roles[row.arm]) ||
      !Object.values(row.roleCostUsdMicros).every(count)
    ) {
      throw new Error('Invalid run metrics, identity, case budget, or role cost coverage');
    }
  }
}

function pairedRuns(runs: Run[]) {
  const pairs = new Map<string, Partial<Record<Arm, Run>>>();
  for (const run of runs) {
    const key = JSON.stringify([run.team, run.storyHash]);
    const pair = pairs.get(key) ?? {};
    if (pair[run.arm]) throw new Error('Duplicate arm for the same team and story');
    pair[run.arm] = run;
    pairs.set(key, pair);
  }
  for (const { baseline: b, candidate: c } of pairs.values()) {
    if (!b || !c) throw new Error('Incomplete baseline/candidate pair');
    if (
      b.segment !== c.segment ||
      b.candidateSha !== c.candidateSha ||
      b.selectionHash !== c.selectionHash ||
      b.focusedCases !== c.focusedCases ||
      b.e2eCases !== c.e2eCases ||
      b.oracle !== c.oracle
    ) {
      throw new Error('Matched arms require the same segment, candidate, selection, case budget and oracle');
    }
  }
}
function ratio(n: number, d: number) {
  return d ? n / d : null;
}
function sum(values: number[]) {
  const value = values.reduce((a, b) => a + b, 0);
  if (!count(value)) throw new Error('Metric sum exceeds supported range');
  return value;
}
function metrics(rows: Run[], teams: Team[], arm: Arm) {
  const total = (read: (r: Run) => number) => sum(rows.map(read));
  const good = rows.filter((r) => r.oracle === 'accept').length;
  const bad = rows.length - good;
  const falseApprovals = rows.filter((r) => r.oracle === 'block' && r.decision === 'accept').length;
  const falseBlocks = rows.filter((r) => r.oracle === 'accept' && r.decision === 'block').length;
  const correctAccepts = good - falseBlocks;
  const caseSlots = total((r) => r.focusedCases + r.e2eCases);
  const firstPass = total((r) => r.firstPassCases);
  const flakes = total((r) => r.recoveredFlakes);
  const allocated = total((r) => r.allocatedFixtures);
  const cleaned = total((r) => r.verifiedCleanups);
  const roleUsdMicros = total((r) => sum(Object.values(r.roleCostUsdMicros)));
  const sharedUsdMicros = total((r) => r.sharedCostUsdMicros);
  const totalUsdMicros = sum([roleUsdMicros, sharedUsdMicros]);
  return {
    stories: rows.length,
    correctAccepts,
    knownGood: good,
    knownBad: bad,
    falseApprovals,
    falseBlocks,
    reviewMinutesPerStory:
      rows.length && rows.every((r) => r.reviewMinutes !== undefined)
        ? total((r) => r.reviewMinutes!) / rows.length
        : null,
    correctDecisionRate: ratio(rows.length - falseApprovals - falseBlocks, rows.length),
    falseApprovalRate: ratio(falseApprovals, bad),
    falseBlockRate: ratio(falseBlocks, good),
    caseSlots,
    firstPass,
    firstPassRate: ratio(firstPass, caseSlots),
    recoveredFlakes: flakes,
    recoveredFlakeRate: ratio(flakes, caseSlots),
    allocated,
    verifiedCleanups: cleaned,
    unverifiedCleanups: allocated - cleaned,
    cleanupRate: ratio(cleaned, allocated),
    roleUsdMicros,
    sharedUsdMicros,
    totalUsdMicros,
    usdPerCorrectlyAcceptedStory: ratio(totalUsdMicros / 1e6, correctAccepts),
    reviewerReworkMinutesPerStory: ratio(
      total((r) => r.reviewerReworkMinutes),
      rows.length,
    ),
    timeToEvidenceMinutesPerStory: ratio(
      total((r) => r.timeToEvidenceMinutes),
      rows.length,
    ),
    onboardingMinutesPerTeam: ratio(sum(teams.map((t) => t.onboardingMinutes[arm])), teams.length),
  };
}
function higher(a: number | null, b: number | null) {
  return a !== null && b !== null && a > b;
}

export function scoreTeamBenchmark(input: unknown) {
  validate(input);
  pairedRuns(input.runs);
  const bySegment = segments.map((segment) => {
    const runs = input.runs.filter((r) => r.segment === segment);
    const participants = new Set(runs.map((r) => r.team));
    const teams = input.teams.filter((t) => t.segment === segment && participants.has(t.id));
    const b = metrics(
      runs.filter((r) => r.arm === 'baseline'),
      teams,
      'baseline',
    );
    const c = metrics(
      runs.filter((r) => r.arm === 'candidate'),
      teams,
      'candidate',
    );
    const sample: string[] = [],
      quality: string[] = [],
      tradeoffs: string[] = [];
    if (teams.length < input.minTeams) sample.push('more-teams');
    if (c.stories < input.minPairs) sample.push('more-story-pairs');
    if (c.knownGood === 0 || c.knownBad === 0) sample.push('missing-good-or-defective-controls');
    if (c.correctAccepts === 0 || b.correctAccepts === 0) sample.push('no-accepted-story-cost-comparison');
    const seededStories = new Set(
      runs
        .filter((r) => r.arm === 'baseline' && r.allocatedFixtures > 0)
        .map((r) => JSON.stringify([r.team, r.storyHash])),
    );
    if (
      !runs.some(
        (r) =>
          r.arm === 'candidate' && r.allocatedFixtures > 0 && seededStories.has(JSON.stringify([r.team, r.storyHash])),
      )
    ) {
      sample.push('no-paired-cleanup-coverage');
    }
    if (!b.totalUsdMicros || !c.totalUsdMicros) sample.push('confirm-complete-cost-coverage');
    if (b.reviewMinutesPerStory === null || c.reviewMinutesPerStory === null) sample.push('missing-total-review-time');
    if (higher(c.reviewMinutesPerStory, b.reviewMinutesPerStory)) tradeoffs.push('more-total-review-time');
    if (c.falseApprovals) quality.push('false-approval');
    if (c.falseBlocks > b.falseBlocks) quality.push('more-false-blocks');
    if (c.firstPass < b.firstPass || c.recoveredFlakes > b.recoveredFlakes) quality.push('first-attempt-regression');
    if (c.unverifiedCleanups) quality.push('unverified-cleanup');
    if (higher(c.usdPerCorrectlyAcceptedStory, b.usdPerCorrectlyAcceptedStory))
      tradeoffs.push('higher-cost-per-accepted-story');
    if (higher(c.reviewerReworkMinutesPerStory, b.reviewerReworkMinutesPerStory))
      tradeoffs.push('more-reviewer-rework');
    if (higher(c.timeToEvidenceMinutesPerStory, b.timeToEvidenceMinutesPerStory))
      tradeoffs.push('longer-time-to-evidence');
    if (higher(c.onboardingMinutesPerTeam, b.onboardingMinutesPerTeam)) tradeoffs.push('longer-onboarding');
    let decision = 'ready-for-pilot-review';
    if (tradeoffs.length) decision = 'review-cost-or-time-tradeoffs';
    if (sample.length) decision = 'collect-more-evidence';
    if (quality.length) decision = 'hold-for-quality';
    if (input.source === 'synthetic') decision = 'demonstration-only';
    return {
      segment,
      matchedTeams: teams.length,
      matchedPairs: c.stories,
      baseline: b,
      candidate: c,
      decision,
      sample,
      quality,
      tradeoffs,
    };
  });
  return {
    version: 1,
    source: input.source,
    marketRankingEligible: false,
    minTeams: input.minTeams,
    minPairs: input.minPairs,
    bySegment,
  };
}
