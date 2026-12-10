import type { Attempt } from './health.ts';

export type ReportVerdict = 'passed' | 'failed' | 'cancelled' | 'pending' | 'skipped' | 'incomplete' | 'unknown';

interface GitHubItem {
  name: string;
  status: string;
  conclusion: string | null;
  started_at?: string | null;
  completed_at?: string | null;
}
export interface CiStep extends GitHubItem {
  number: number;
}
export interface CiJob extends GitHubItem {
  id: number;
  steps?: CiStep[];
}

export interface PilotEvidence {
  selected: string[];
  discovered?: string[];
  playwright?: Attempt[];
  allure?: Attempt[];
  allureHtml?: boolean;
  cleanupPassed?: boolean;
  remainingFixtures?: number;
  exitCode?: number | null;
  interrupted?: boolean;
}
export interface CiReportInput {
  repository: string;
  runId: number;
  attempt: number;
  sha: string;
  event: string;
  ref: string;
  workflow: string;
  status: string;
  conclusion: string | null;
  environment?: string;
  selection?: string;
  selectedCases?: string[];
  jobs: CiJob[];
  jobsComplete: boolean;
  browserExpected: boolean;
  pilot?: PilotEvidence;
  rehearsal?: PilotEvidence;
  rehearsalCaseId?: string;
  persistenceVerdict?: 'passed' | 'failed' | 'incomplete';
}

const validId = (id: number) => Number.isSafeInteger(id) && id > 0;
const nonnegative = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
const labelLimit = 240;

// Keep external input inside one inert inline-code cell. A vertical bar can split
// a GFM table even inside a code span. A backtick can terminate the span.
function label(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return 'Unknown';
  const display = value
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/(?:[a-z][a-z\d+.-]*:\/\/|www\.)[^\s]+/gi, 'external reference omitted')
    .replace(
      /[|\\`<>\[\]()]/g,
      (char) =>
        ({ '|': '¦', '\\': '⧵', '`': '′', '<': '‹', '>': '›', '[': '［', ']': '］', '(': '（', ')': '）' })[char]!,
    )
    .trim();
  if (!display) return 'Unknown';
  return '`' + (display.length > labelLimit ? display.slice(0, labelLimit) + '…' : display) + '`';
}

function state(status: string, conclusion: string | null): ReportVerdict {
  if (['queued', 'requested', 'waiting', 'pending', 'in_progress'].includes(status)) return 'pending';
  if (status !== 'completed') return 'unknown';
  switch (conclusion) {
    case 'success':
      return 'passed';
    case 'failure':
    case 'timed_out':
    case 'startup_failure':
    case 'action_required':
    case 'stale':
      return 'failed';
    case 'cancelled':
      return 'cancelled';
    case 'skipped':
    case 'neutral':
      return 'skipped';
    default:
      return 'unknown';
  }
}

function duration(item: GitHubItem): string {
  const time = (stamp?: string | null) => (stamp && /(?:Z|[+-]\d\d:\d\d)$/i.test(stamp) ? Date.parse(stamp) : NaN);
  const start = time(item.started_at);
  const end = time(item.completed_at);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return 'Unknown';
  const seconds = Math.floor((end - start) / 1000);
  return seconds >= 60 ? Math.floor(seconds / 60) + 'm ' + (seconds % 60) + 's' : seconds + 's';
}

const list = (ids: unknown): ids is string[] =>
  Array.isArray(ids) && ids.every((id) => typeof id === 'string' && id.trim().length > 0);
function identicalIds(a: string[], b: string[]) {
  return (
    a.length === b.length &&
    new Set(a).size === a.length &&
    new Set(b).size === b.length &&
    a.every((id) => b.includes(id))
  );
}

function reporter(rows: unknown, name: string, selected: string[], missing: Set<string>, failures: Set<string>) {
  const index = new Map<string, Map<number, Attempt['status']>>();
  if (!Array.isArray(rows)) {
    missing.add(name + ' results are missing.');
    return index;
  }
  for (const row of rows as Attempt[]) {
    if (
      !row ||
      typeof row.id !== 'string' ||
      !row.id.trim() ||
      !nonnegative(row.attempt) ||
      !['passed', 'failed', 'skipped', 'interrupted'].includes(row.status)
    ) {
      missing.add(name + ' contains an unknown or malformed case result.');
      continue;
    }
    if (!selected.includes(row.id)) failures.add(name + ' contains an unselected case.');
    const attempts = index.get(row.id) ?? new Map<number, Attempt['status']>();
    if (attempts.has(row.attempt)) failures.add(name + ' contains a duplicate attempt.');
    attempts.set(row.attempt, row.status);
    index.set(row.id, attempts);
  }
  for (const id of selected) {
    const attempts = index.get(id);
    if (!attempts?.has(0)) missing.add(name + ' lacks a first attempt for a selected case.');
    if (attempts && [...attempts.keys()].sort((a, b) => a - b).some((attempt, position) => attempt !== position)) {
      missing.add(name + ' has an incomplete attempt sequence.');
    }
  }
  return index;
}

function history(attempts?: Map<number, Attempt['status']>) {
  if (!attempts?.size) return 'Missing';
  return [...attempts]
    .sort(([a], [b]) => a - b)
    .map(([n, status]) => '#' + n + ' ' + status)
    .join(', ');
}

function browserSection(title: string, data: PilotEvidence | undefined, requested?: string[], expectedRedId?: string) {
  const lines = ['## ' + title, ''];
  const failures = new Set<string>();
  const missing = new Set<string>();
  if (!data) {
    lines.push('Evidence is missing for this attempt.');
    if (requested?.length) lines.push('', 'Selected cases: ' + requested.map(label).join(', '));
    return { lines, verdict: 'incomplete' as ReportVerdict, problems: ['Missing browser evidence for this attempt.'] };
  }
  const selected = list(requested) ? requested : list(data.selected) ? data.selected : [];
  if (!selected.length || !identicalIds(selected, selected))
    missing.add('A complete, unique case selection is required.');
  if (!list(data.selected)) missing.add('The runner did not record its case selection.');
  else if (!identicalIds(data.selected, selected))
    failures.add('The runner selection differs from the declared selection.');
  const discovered = list(data.discovered) ? data.discovered : undefined;
  if (!discovered) missing.add('Discovery evidence is missing.');
  else if (!identicalIds(selected, discovered)) failures.add('Discovered cases differ from the selection.');
  const pw = reporter(data.playwright, 'Playwright', selected, missing, failures);
  const ar = reporter(data.allure, 'Allure', selected, missing, failures);
  const ids = [...new Set([...selected, ...(discovered ?? []), ...pw.keys(), ...ar.keys()])];
  const failedCases = ids.filter((id) =>
    [pw.get(id), ar.get(id)].some((rows) => rows && [...rows.values()].includes('failed')),
  );
  let firstPass = 0;
  for (const id of ids) {
    const actual = pw.get(id);
    const reported = ar.get(id);
    if (selected.includes(id) && actual?.get(0) === 'passed') firstPass++;
    if (actual && reported && history(actual) !== history(reported))
      failures.add('Playwright and Allure disagree about an attempt.');
    if (actual && (actual.size > 1 || [...actual.keys()].some((n) => n > 0))) failures.add('The run includes a retry.');
    if (actual?.has(0) && actual.get(0) !== (expectedRedId === id ? 'failed' : 'passed')) {
      failures.add(
        expectedRedId
          ? 'The rehearsal did not produce its expected first-attempt result.'
          : 'A selected case did not pass on its first attempt.',
      );
    }
  }
  if (expectedRedId && !identicalIds(selected, [expectedRedId]))
    failures.add('The rehearsal selected a different case.');
  if (typeof data.allureHtml !== 'boolean') missing.add('Allure generation status is missing.');
  else if (!data.allureHtml) failures.add('Allure HTML generation failed.');
  if (typeof data.cleanupPassed !== 'boolean' || !nonnegative(data.remainingFixtures))
    missing.add('Fixture cleanup evidence is incomplete.');
  if (data.cleanupPassed === false || (nonnegative(data.remainingFixtures) && data.remainingFixtures !== 0))
    failures.add('Fixture cleanup failed or left owned resources.');
  if (!nonnegative(data.exitCode)) missing.add('The test process exit code is missing.');
  else if (data.exitCode !== (expectedRedId ? 1 : 0))
    failures.add('The test process returned an unexpected exit code.');
  if (typeof data.interrupted !== 'boolean') missing.add('The final interruption status is missing.');
  const verdict: ReportVerdict =
    data.interrupted === true ? 'cancelled' : failures.size ? 'failed' : missing.size ? 'incomplete' : 'passed';
  lines.push(
    'Evidence verdict: **' + verdict + '**.',
    '',
    'Selected: ' +
      selected.length +
      '. Discovered: ' +
      (discovered?.length ?? 'unknown') +
      '. Playwright first-pass: ' +
      (Array.isArray(data.playwright) && selected.length ? firstPass + '/' + selected.length : 'unknown') +
      '.',
    '',
    'Allure HTML: ' +
      (data.allureHtml === true ? 'generated' : data.allureHtml === false ? 'failed' : 'unknown') +
      '. Fixture cleanup: ' +
      (data.cleanupPassed === true ? 'verified' : data.cleanupPassed === false ? 'failed' : 'unknown') +
      '. Remaining fixtures: ' +
      (nonnegative(data.remainingFixtures) ? data.remainingFixtures : 'unknown') +
      '. Test exit code: ' +
      (nonnegative(data.exitCode) ? data.exitCode : 'unknown') +
      '.',
  );
  if (expectedRedId && verdict === 'passed')
    lines.push(
      '',
      'Expected red rehearsal verified. The intentional failure was recorded by both reporters with verified cleanup.',
    );
  if (ids.length) {
    lines.push(
      '',
      '| Case | Selected | Discovered | Playwright attempts | Allure attempts |',
      '| --- | --- | --- | --- | --- |',
    );
    for (const id of ids)
      lines.push(
        '| ' +
          label(id) +
          ' | ' +
          (selected.includes(id) ? 'Yes' : 'No') +
          ' | ' +
          (discovered ? (discovered.includes(id) ? 'Yes' : 'No') : 'Unknown') +
          ' | ' +
          history(pw.get(id)) +
          ' | ' +
          history(ar.get(id)) +
          ' |',
      );
  }
  if (data.interrupted === true) lines.push('', 'Execution was interrupted.');
  if (failures.size || missing.size) lines.push('', ...[...failures, ...missing].map((reason) => '- ' + reason));
  const problems = [...failures, ...missing];
  if (verdict !== 'passed' && failedCases.length)
    problems.unshift('**Cases with recorded failures:** ' + failedCases.map(label).join(', ') + '.');
  if (data.interrupted === true) problems.unshift('The browser run was interrupted.');
  return { lines, verdict, problems };
}

function jobsSection(jobs: CiJob[], complete: boolean, runUrl: string) {
  const lines = ['## Jobs and steps', ''];
  const faults: string[] = [];
  const states: ReportVerdict[] = [];
  if (!complete) lines.push('Job inventory is incomplete for this attempt.', '');
  if (!jobs.length) lines.push('No jobs were reported.');
  for (const job of jobs) {
    const knownId = validId(job.id);
    const jobUrl = knownId ? runUrl + '/job/' + job.id : undefined;
    const outcome = state(job.status, job.conclusion);
    states.push(outcome);
    if (!knownId) states.push('incomplete');
    const name = label(job.name);
    const jobRef = jobUrl ? '[Job logs](' + jobUrl + ')' : 'Log link unavailable';
    lines.push(
      '### ' + name,
      '',
      'Status: **' +
        outcome +
        '**. GitHub conclusion: ' +
        label(job.conclusion) +
        '. Duration: ' +
        duration(job) +
        '. ' +
        jobRef,
      '',
    );
    if (outcome === 'failed' || outcome === 'cancelled') faults.push(name + ' — ' + outcome + '. ' + jobRef);
    if (!Array.isArray(job.steps) || job.steps.length === 0) {
      lines.push('Step details are unavailable.', '');
      // Skipped or never-started jobs do not necessarily provide steps.
      if (outcome === 'passed') {
        states.push('incomplete');
        faults.push(name + ' has no step inventory. ' + jobRef);
      }
      continue;
    }
    lines.push('| Step | Status | GitHub conclusion | Duration | Logs |', '| --- | --- | --- | --- | --- |');
    for (const step of job.steps) {
      const result = state(step.status, step.conclusion);
      const stepRef =
        jobUrl && validId(step.number) ? '[Step logs](' + jobUrl + '#step:' + step.number + ':1)' : 'Unavailable';
      const stepName = label(step.name);
      if (outcome === 'passed' && (result === 'unknown' || result === 'pending')) {
        states.push('incomplete');
        faults.push(name + ' → ' + stepName + ' has no final step conclusion. ' + stepRef);
      }
      if (result === 'failed' || result === 'cancelled') {
        states.push(result);
        faults.push(name + ' → ' + stepName + ' — ' + result + '. ' + stepRef);
      }
      lines.push(
        '| ' +
          stepName +
          ' | ' +
          result +
          ' | ' +
          label(step.conclusion) +
          ' | ' +
          duration(step) +
          ' | ' +
          stepRef +
          ' |',
      );
    }
    lines.push('');
  }
  if (faults.length) lines.push('### Jobs and steps requiring attention', '', ...faults.map((note) => '- ' + note), '');
  return { lines, states, faults };
}

function overall(
  run: ReportVerdict,
  jobs: ReportVerdict[],
  complete: boolean,
  sections: ReportVerdict[],
): ReportVerdict {
  if (run === 'cancelled') return 'cancelled';
  if (run === 'failed' || jobs.includes('failed') || sections.includes('failed')) return 'failed';
  if (run === 'pending') return 'pending';
  if (jobs.includes('cancelled') || sections.includes('cancelled')) return 'cancelled';
  if (!complete || !jobs.length || jobs.includes('incomplete') || sections.includes('incomplete')) return 'incomplete';
  if (run === 'unknown' || jobs.includes('unknown')) return 'unknown';
  if (jobs.includes('pending')) return 'pending';
  if (run === 'skipped' || jobs.every((job) => job === 'skipped')) return 'skipped';
  return 'passed';
}

/** Render a sanitized summary. No filesystem, clock, network or GitHub credentials are required. */
export function generateCiReport(input: CiReportInput): { filename: string; markdown: string; verdict: ReportVerdict } {
  const repo = input.repository;
  const slug = /^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/;
  if (
    typeof repo !== 'string' ||
    !slug.test(repo) ||
    repo.split('/').some((part) => part === '.' || part === '..') ||
    !validId(input.runId) ||
    !validId(input.attempt)
  )
    throw new Error('Valid GitHub repository, run ID and attempt required');
  const runUrl = 'https://github.com/' + repo + '/actions/runs/' + input.runId;
  const attemptUrl = runUrl + '/attempts/' + input.attempt;
  const knownSha = typeof input.sha === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(input.sha);
  const inventory = Array.isArray(input.jobs) ? input.jobs : [];
  const jobs = jobsSection(inventory, input.jobsComplete === true, runUrl);
  const browser =
    input.browserExpected || input.pilot
      ? browserSection('Selected browser run', input.pilot, input.selectedCases)
      : undefined;
  const rehearsal = input.rehearsalCaseId
    ? browserSection('Intentional failure rehearsal', input.rehearsal, [input.rehearsalCaseId], input.rehearsalCaseId)
    : undefined;
  const run = state(input.status, input.conclusion);
  const checks = [browser?.verdict, rehearsal?.verdict].filter((v): v is ReportVerdict => v !== undefined);
  if (input.persistenceVerdict) checks.push(input.persistenceVerdict);
  if (!knownSha || !input.event?.trim() || !input.workflow?.trim()) checks.push('incomplete');
  const verdict = overall(run, jobs.states, input.jobsComplete === true, checks);
  const lines = [
    '# CI report · run ' + input.runId + ' · attempt ' + input.attempt,
    '',
    'Overall verdict: **' + verdict + '**. [GitHub run attempt](' + attemptUrl + ')',
    '',
  ];
  if (verdict !== 'passed') {
    const problems = [...jobs.faults];
    if (browser) problems.push(...browser.problems);
    if (rehearsal) problems.push(...rehearsal.problems.map((reason) => 'Rehearsal: ' + reason));
    if (!input.jobsComplete || !inventory.length)
      problems.push('The complete job list was unavailable for this attempt.');
    if (!problems.length)
      problems.push('GitHub run status: ' + label(input.status) + '. Conclusion: ' + label(input.conclusion) + '.');
    lines.push('## What needs attention', '', ...problems.map((problem) => '- ' + problem), '');
  }
  lines.push(
    '| Run detail | Value |',
    '| --- | --- |',
    '| Repository | ' + label(repo) + ' |',
    '| Workflow | ' + label(input.workflow) + ' |',
    '| Event | ' + label(input.event) + ' |',
    '| Ref | ' + label(input.ref) + ' |',
    '| Commit | ' +
      (knownSha ? '[' + input.sha + '](https://github.com/' + repo + '/commit/' + input.sha + ')' : 'Unknown') +
      ' |',
    '| GitHub status | ' + label(input.status) + ' |',
    '| GitHub conclusion | ' + label(input.conclusion) + ' |',
    '| Environment | ' + (input.environment ? label(input.environment) : browser ? 'Unknown' : 'Not applicable') + ' |',
    '| Selection | ' + (input.selection ? label(input.selection) : browser ? 'Unknown' : 'Not applicable') + ' |',
    '',
  );
  if (!knownSha) lines.push('An immutable commit SHA was unavailable.', '');
  lines.push(...jobs.lines, '');
  if (browser) lines.push(...browser.lines, '');
  else lines.push('Browser evidence was outside the scope of this workflow.', '');
  if (rehearsal) lines.push(...rehearsal.lines, '');
  if (input.rehearsal && !rehearsal)
    lines.push(
      'Additional evidence was supplied without a declared rehearsal case and was excluded from the verdict.',
      '',
    );
  return {
    filename: 'ci-run-' + input.runId + '-attempt-' + input.attempt + '.md',
    markdown: lines.join('\n').trimEnd() + '\n',
    verdict,
  };
}
