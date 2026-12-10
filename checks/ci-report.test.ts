import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateCiReport, type CiReportInput, type PilotEvidence } from '../src/ci-report.ts';
import type { Attempt } from '../src/health.ts';

const sha = 'a'.repeat(40);
const success = { status: 'completed', conclusion: 'success' };
const timed = { started_at: '2026-12-10T13:00:00Z', completed_at: '2026-12-10T13:01:04Z' };
const id = 'D17-C1';
const passed: Attempt = { id, attempt: 0, status: 'passed' };

function evidence(): PilotEvidence {
  return {
    selected: [id],
    discovered: [id],
    playwright: [passed],
    allure: [passed],
    allureHtml: true,
    cleanupPassed: true,
    remainingFixtures: 0,
    exitCode: 0,
    interrupted: false,
  };
}
function run(): CiReportInput {
  return {
    repository: 'qa-owner/qa.agentic',
    runId: 1234,
    attempt: 2,
    sha,
    event: 'push',
    ref: 'refs/heads/main',
    workflow: 'QA core',
    ...success,
    environment: 'qa',
    selection: 'story',
    selectedCases: [id],
    jobs: [
      {
        id: 81,
        name: 'QA pilot',
        ...success,
        ...timed,
        steps: [{ name: 'Run tests', number: 2, ...success, ...timed }],
      },
    ],
    jobsComplete: true,
    browserExpected: true,
    pilot: evidence(),
  };
}

test('a complete report ties a browser result to the exact run attempt and separates the expected rehearsal', () => {
  const input = run();
  const red: Attempt = { id: 'D17-C2', attempt: 0, status: 'failed' };
  input.rehearsalCaseId = red.id;
  input.rehearsal = {
    ...evidence(),
    selected: [red.id],
    discovered: [red.id],
    playwright: [red],
    allure: [red],
    exitCode: 1,
  };
  const report = generateCiReport(input);
  assert.equal(report.filename, 'ci-run-1234-attempt-2.md');
  assert.equal(report.verdict, 'passed');
  for (const text of [
    'runs/1234/attempts/2',
    '/commit/' + sha,
    'first-pass: 1/1',
    '1m 4s',
    'D17-C1',
    'Expected red rehearsal verified',
    '#0 failed',
    'GitHub conclusion',
    'Remaining fixtures: 0',
  ])
    assert.ok(report.markdown.includes(text), text);
  assert.deepEqual(generateCiReport(input), report);
  assert.notEqual(generateCiReport({ ...input, attempt: 3 }).filename, report.filename);
});

test('case failure, premature success and a broken rehearsal are materially different', () => {
  const input = run();
  const failed: Attempt = { ...passed, status: 'failed' };
  input.pilot = { ...evidence(), playwright: [failed], allure: [failed], exitCode: 1 };
  assert.equal(generateCiReport(input).verdict, 'failed');
  input.rehearsalCaseId = id;
  input.rehearsal = input.pilot;
  assert.equal(generateCiReport(input).verdict, 'failed');
  input.pilot = evidence();
  input.rehearsal = evidence();
  const broken = generateCiReport(input);
  assert.equal(broken.verdict, 'failed');
  assert.match(broken.markdown, /rehearsal did not produce/);
  assert.doesNotMatch(broken.markdown, /Expected red rehearsal verified/);
});

test('setup failure points to the actual failed step even with no browser evidence', () => {
  const input = run();
  delete input.pilot;
  const job = input.jobs[0]!;
  job.conclusion = 'failure';
  Object.assign(job.steps![0]!, { name: 'Install pinned tools', number: 3, conclusion: 'failure' });
  input.conclusion = 'failure';
  const { verdict, markdown } = generateCiReport(input);
  assert.equal(verdict, 'failed');
  assert.match(markdown, /Install pinned tools.*Step logs.*runs\/1234\/job\/81#step:3:1/);
  assert.match(markdown, /Evidence is missing/);
  assert.match(markdown, /Selected cases:.*D17-C1/);
});

test('partial or absent evidence never yields a successful browser report', () => {
  const cases: Partial<PilotEvidence>[] = [
    { allure: undefined },
    { playwright: [] },
    { discovered: undefined },
    { cleanupPassed: undefined },
    { remainingFixtures: undefined },
    { exitCode: null },
    { interrupted: undefined },
    { allureHtml: undefined },
  ];
  for (const partial of cases)
    assert.equal(generateCiReport({ ...run(), pilot: { ...evidence(), ...partial } }).verdict, 'incomplete');
  assert.equal(generateCiReport({ ...run(), pilot: undefined }).verdict, 'incomplete');
  for (const partial of [
    { remainingFixtures: 1 },
    { allureHtml: false },
    { cleanupPassed: false },
    { selected: ['other'] },
    { discovered: ['other'] },
    { allure: [{ ...passed, status: 'failed' as const }] },
  ]) {
    assert.equal(generateCiReport({ ...run(), pilot: { ...evidence(), ...partial } }).verdict, 'failed');
  }
});

test('a retry preserves first-attempt failure and contradicting report counts cannot turn green', () => {
  const rows: Attempt[] = [
    { ...passed, status: 'failed' },
    { ...passed, attempt: 1 },
  ];
  const input = { ...run(), pilot: { ...evidence(), playwright: rows, allure: rows } };
  const { verdict, markdown } = generateCiReport(input);
  assert.equal(verdict, 'failed');
  assert.match(markdown, /first-pass: 0\/1/);
  assert.match(markdown, /#0 failed, #1 passed/);
  assert.equal(generateCiReport({ ...run(), pilot: { ...evidence(), allure: [passed, passed] } }).verdict, 'failed');
});

test('cancellation, unknown results, pending jobs and incomplete job pagination remain explicit', () => {
  assert.equal(generateCiReport({ ...run(), conclusion: 'cancelled', pilot: undefined }).verdict, 'cancelled');
  assert.equal(generateCiReport({ ...run(), status: 'in_progress', conclusion: null }).verdict, 'pending');
  assert.equal(generateCiReport({ ...run(), conclusion: 'unmapped-result' }).verdict, 'unknown');
  assert.equal(generateCiReport({ ...run(), jobsComplete: false }).verdict, 'incomplete');
  assert.equal(generateCiReport({ ...run(), jobs: [] }).verdict, 'incomplete');
  assert.equal(generateCiReport({ ...run(), sha: 'unavailable' }).verdict, 'incomplete');
  assert.equal(generateCiReport({ ...run(), browserExpected: false, pilot: undefined }).verdict, 'passed');
  const skipped = { ...run(), browserExpected: false, pilot: undefined };
  skipped.jobs[0]!.conclusion = 'skipped';
  skipped.jobs[0]!.steps = [];
  assert.equal(generateCiReport(skipped).verdict, 'skipped');
});

test('untrusted labels stay inert and links come only from validated GitHub identifiers', () => {
  const input = run();
  const unsafe = 'tricky\n| ` [link](https://invalid.example/a) <tag>\u202e';
  input.ref = unsafe;
  input.jobs[0]!.name = unsafe;
  input.jobs[0]!.steps![0]!.name = unsafe;
  const text = generateCiReport(input).markdown;
  assert.doesNotMatch(text, /invalid\.example|<tag>|\u202e|tricky\n/);
  assert.match(text, /external reference omitted/);
  assert.ok(
    [...text.matchAll(/\]\(([^)]+)\)/g)].every((match) =>
      match[1]!.startsWith('https://github.com/qa-owner/qa.agentic/'),
    ),
  );
  for (const identity of [{ repository: 'owner/../x' }, { repository: 'owner/..' }, { runId: 0 }, { attempt: NaN }]) {
    assert.throws(() => generateCiReport({ ...input, ...identity }), /Valid GitHub/);
  }
});
