import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { scoreTeamBenchmark } from '../examples/team-benchmark/benchmark.ts';

function fixture() {
  return JSON.parse(readFileSync(new URL('../examples/team-benchmark/pilot-template.json', import.meta.url), 'utf8'));
}

test('paired review effort includes first review, preserves missing time and flags a slower candidate', () => {
  const p = fixture();
  const cohort = () => scoreTeamBenchmark(p).bySegment[0]!;
  p.runs[1].reviewMinutes = 75;
  assert.ok(cohort().tradeoffs.includes('more-total-review-time'));
  delete p.runs[1].reviewMinutes;
  assert.equal(cohort().candidate.reviewMinutesPerStory, null);
  assert.ok(cohort().sample.includes('missing-total-review-time'));
  p.runs[1].reviewMinutes = p.runs[1].reviewerReworkMinutes - 1;
  assert.throws(cohort, /Invalid run metrics/);
});
test('public demo emits segment aggregates and remains ineligible for market ranking', () => {
  const output = JSON.parse(
    execFileSync(process.execPath, ['examples/team-benchmark/score.ts', '--demo'], { encoding: 'utf8' }),
  );
  assert.equal(output.source, 'synthetic');
  assert.equal(output.marketRankingEligible, false);
  assert.deepEqual(
    output.bySegment.map((row: { segment: string }) => row.segment),
    ['small', 'medium', 'enterprise'],
  );
  for (const s of output.bySegment) {
    assert.equal(s.decision, 'demonstration-only');
    assert.equal(s.matchedPairs, 2);
    assert.equal(s.matchedTeams, 1);
    assert.ok(s.sample.includes('more-teams'));
    assert.equal(s.candidate.usdPerCorrectlyAcceptedStory, 17);
    assert.equal(s.baseline.usdPerCorrectlyAcceptedStory, 25);
    assert.equal(s.candidate.firstPassRate, 0.75);
  }
  assert.equal(JSON.stringify(output).includes('demo-enterprise'), false);
  assert.notEqual(spawnSync(process.execPath, ['examples/team-benchmark/score.ts']).status, 0);
});
test('measured score separates sample sufficiency and time/cost tradeoffs from quality holds', () => {
  const p = fixture();
  p.source = 'measured';
  assert.equal(scoreTeamBenchmark(p).bySegment[0]!.decision, 'collect-more-evidence');
  p.minPairs = 2;
  p.minTeams = 1;
  const scored = () => scoreTeamBenchmark(p).bySegment[0]!;
  assert.equal(scored().decision, 'ready-for-pilot-review');
  p.teams[0].onboardingMinutes.candidate = 60;
  assert.equal(scored().decision, 'review-cost-or-time-tradeoffs');
  const candidateBlock = p.runs[3];
  candidateBlock.decision = 'accept';
  candidateBlock.verifiedCleanups = 0;
  candidateBlock.firstPassCases = 0;
  candidateBlock.recoveredFlakes = 1;
  const red = scored();
  assert.equal(red.decision, 'hold-for-quality');
  assert.equal(red.candidate.falseApprovalRate, 1);
  assert.equal(red.candidate.usdPerCorrectlyAcceptedStory, 17);
  assert.deepEqual(red.quality, ['false-approval', 'first-attempt-regression', 'unverified-cleanup']);
});
test('small-team evidence never masks medium-team friction or satisfies its sample floor', () => {
  const p = fixture();
  p.source = 'measured';
  p.minPairs = 2;
  p.minTeams = 1;
  const byCohort = () => new Map(scoreTeamBenchmark(p).bySegment.map((row) => [row.segment, row]));
  assert.equal(byCohort().get('small')!.decision, 'ready-for-pilot-review');
  assert.ok(byCohort().get('medium')!.tradeoffs.includes('longer-onboarding'));
  const medium = p.runs.find(
    (row: { segment: string; arm: string; oracle: string }) =>
      row.segment === 'medium' && row.arm === 'candidate' && row.oracle === 'block',
  );
  medium.decision = 'accept';
  assert.equal(byCohort().get('medium')!.decision, 'hold-for-quality');
  assert.equal(byCohort().get('small')!.quality.length, 0);
  p.runs = p.runs.filter((row: { segment: string }) => row.segment !== 'medium');
  assert.equal(byCohort().get('medium')!.decision, 'collect-more-evidence');
  assert.equal(byCohort().get('medium')!.matchedPairs, 0);
  assert.equal(byCohort().get('enterprise')!.matchedPairs, 2);
});
test('zero denominators remain unknown, and unmatched onboarding does not inflate sample size', () => {
  const p = fixture();
  p.source = 'measured';
  p.runs = [];
  const s = scoreTeamBenchmark(p).bySegment[0]!;
  assert.equal(s.matchedTeams, 0);
  assert.equal(s.baseline.usdPerCorrectlyAcceptedStory, null);
  assert.equal(s.candidate.cleanupRate, null);
  assert.equal(s.candidate.onboardingMinutesPerTeam, null);
  assert.equal(s.candidate.falseApprovalRate, null);
  assert.equal(s.decision, 'collect-more-evidence');
});
test('rejects mismatched story, revision, segment, selection, budget and missing roles', () => {
  for (const [key, value] of Object.entries({
    storyHash: 'f'.repeat(64),
    candidateSha: 'c'.repeat(40),
    segment: 'enterprise',
    focusedCases: 3,
    e2eCases: 2,
    selectionHash: 'f'.repeat(64),
    oracle: 'block',
    roleCostUsdMicros: { reviewer: 2 },
    recoveredFlakes: 10,
    verifiedCleanups: 15,
    sharedCostUsdMicros: -1,
  })) {
    const p = fixture();
    p.runs[1][key] = value;
    assert.throws(() => scoreTeamBenchmark(p), Error, key);
  }
  const p = fixture();
  p.runs.push(p.runs[0]);
  assert.throws(() => scoreTeamBenchmark(p), /Duplicate/);
  const missing = fixture();
  missing.runs.pop();
  assert.throws(() => scoreTeamBenchmark(missing), /Incomplete/);
  const legacy = fixture();
  legacy.teams[0].segment = 'smb';
  assert.throws(() => scoreTeamBenchmark(legacy), /small or medium/);
});
