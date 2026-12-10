import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { generateCiReport, type CiJob, type CiReportInput, type CiStep, type PilotEvidence } from '../src/ci-report.ts';
import { cases, selectCases } from '../pilot/catalog.ts';

export const workflows = new Map([
  ['QA core verification', '.github/workflows/qa-core.yml'],
  ['QA code quality', '.github/workflows/code-quality.yml'],
  ['Synthetic browser pilot', '.github/workflows/qa-pilot.yml'],
]);
const managedCodeQlPath = 'dynamic/github-code-scanning/codeql';

type Mode = 'normal' | 'recovery';
type Rec = Record<string, unknown>;
type Reader = (path: string) => Promise<unknown>;
const object = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v);
const positive = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0;
const clean = (v: unknown): string => (typeof v === 'string' ? v : '');
const parse = (s: string | undefined): unknown => {
  if (!s || s.length > 65536) return undefined;
  try {
    return JSON.parse(s);
  } catch {
    return undefined;
  }
};

function publicText(v: unknown): string {
  return clean(v)
    .slice(0, 512)
    .replace(/\b(?:Bearer|Basic)\s+\S+/gi, '[redacted]')
    .replace(/\b(?:api[_-]?key|token|password|secret)\s*[:=]\s*\S+/gi, '[redacted]')
    .replace(/\b(?:github_pat_|gh[pousr]_|AKIA|xox[baprs]-)[A-Za-z0-9_-]{12,}/g, '[redacted]')
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, '[redacted]');
}
function item(row: Rec) {
  return {
    name: publicText(row.name),
    status: publicText(row.status),
    conclusion: publicText(row.conclusion) || null,
    started_at: clean(row.started_at) || null,
    completed_at: clean(row.completed_at) || null,
  };
}
function job(row: Rec): CiJob {
  const steps: CiStep[] | undefined = Array.isArray(row.steps)
    ? row.steps.map((step) => {
        if (!object(step)) throw new Error('Invalid step');
        const result = { ...item(step), number: Number(step.number) };
        // An unnamed shell step's display name can contain the shell program.
        if (
          /^Run\s/i.test(result.name) &&
          !/^Run actions\/[a-z-]+@[a-z\d.]+$/i.test(result.name) &&
          !/^Run (the offline policy suite|pilot contract checks|selected synthetic cases|quality check)$/.test(
            result.name,
          )
        ) {
          result.name = 'Run command';
        }
        return result;
      })
    : undefined;
  return { ...item(row), id: Number(row.id), steps };
}

export async function listPages(read: Reader, path: string, field: 'jobs' | 'artifacts') {
  const rows: Rec[] = [];
  const seen = new Set<number>();
  let expected: number | undefined;
  try {
    for (let page = 1; ; page++) {
      const body = await read(path + (path.includes('?') ? '&' : '?') + 'per_page=100&page=' + page);
      if (
        !object(body) ||
        !Array.isArray(body[field]) ||
        !Number.isSafeInteger(body.total_count) ||
        Number(body.total_count) < 0
      )
        throw new Error('Invalid metadata');
      expected ??= Number(body.total_count);
      if (expected !== body.total_count) throw new Error('Changed inventory');
      const batch = body[field] as unknown[];
      for (const row of batch) {
        if (!object(row) || !positive(row.id) || seen.has(row.id)) throw new Error('Invalid item');
        seen.add(row.id);
        rows.push(row);
      }
      if (rows.length === expected) return { rows, complete: true };
      if (rows.length > expected || batch.length < 100) break;
    }
  } catch {
    /* Keep already retrieved metadata and identify incomplete coverage. */
  }
  return { rows, complete: false };
}

export function upstreamResult(value: unknown): string | null {
  if (
    !Array.isArray(value) ||
    !value.length ||
    value.some((v) => !['failure', 'cancelled', 'skipped', 'success'].includes(v))
  )
    return null;
  if (value.includes('failure')) return 'failure';
  if (value.includes('cancelled')) return 'cancelled';
  if (value.includes('skipped')) return 'skipped';
  return 'success';
}

function upstreamJob(name: string) {
  const segments = name.split(' / ').map((part) => part.trim());
  const leaf = segments.at(-1);
  return leaf !== 'QA core policy tests' && leaf !== 'Deliver CI run report' && !segments.includes('report');
}

function pilotEvidence(s: string | undefined, run: number, attempt: number): PilotEvidence | undefined {
  const data = parse(s);
  if (!object(data) || String(data.sourceRunId) !== String(run) || String(data.sourceAttempt) !== String(attempt))
    return;
  const known = (v: unknown) => cases.some((id) => id === v);
  for (const field of ['selected', 'discovered'] as const) {
    if (data[field] === undefined && field === 'discovered') continue;
    if (!Array.isArray(data[field]) || !(data[field] as unknown[]).every(known)) return;
  }
  for (const field of ['playwright', 'allure'] as const) {
    const rows = data[field];
    if (rows !== undefined && (!Array.isArray(rows) || !rows.every((r) => object(r) && known(r.id)))) return;
  }
  // The renderer consumes only the typed, enumerated results and numerical/boolean gates.
  return data as unknown as PilotEvidence;
}

export async function buildDelivery(mode: Mode, env: NodeJS.ProcessEnv, event: unknown, read: Reader) {
  if (!object(event)) throw new Error('Missing GitHub event');
  const repository = clean(env.GITHUB_REPOSITORY);
  if (
    !/^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/.test(repository) ||
    repository.split('/').some((part) => part === '.' || part === '..')
  )
    throw new Error('Invalid source repository');
  const recovery = mode === 'recovery';
  const base = '/repos/' + repository + '/actions/runs/';
  const inputs = object(event.inputs) ? event.inputs : {};
  const backfill = recovery && env.GITHUB_EVENT_NAME === 'workflow_dispatch';
  let wr = object(event.workflow_run) ? event.workflow_run : {};
  if (backfill) {
    if (
      !object(event.repository) ||
      event.repository.full_name !== repository ||
      env.GITHUB_REF !== 'refs/heads/' + clean(event.repository.default_branch)
    )
      throw new Error('Backfill requires the default branch');
    const sourceId = Number(inputs.source_run_id);
    const sourceAttempt = Number(inputs.source_attempt);
    if (!positive(sourceId) || !positive(sourceAttempt)) throw new Error('Invalid backfill run or attempt');
    const source = await read(base + sourceId + '/attempts/' + sourceAttempt);
    if (
      !object(source) ||
      source.id !== sourceId ||
      source.run_attempt !== sourceAttempt ||
      source.path !== managedCodeQlPath ||
      source.event !== 'dynamic'
    )
      throw new Error('Unverified managed CodeQL attempt');
    wr = source;
  }
  const runId = Number(recovery ? wr.id : env.GITHUB_RUN_ID);
  const attempt = Number(recovery ? wr.run_attempt : env.GITHUB_RUN_ATTEMPT);
  // Managed run names are display titles ("PR #10", "Push on main", etc.). The provider owns this exact path.
  const managedScan = recovery && wr.path === managedCodeQlPath && wr.event === 'dynamic';
  const workflow = managedScan ? 'CodeQL' : clean(recovery ? wr.name : env.GITHUB_WORKFLOW);
  if (!positive(runId) || !positive(attempt) || (!managedScan && !workflows.has(workflow)))
    throw new Error('Unsupported source run');
  if (
    recovery &&
    (wr.status !== 'completed' ||
      (!managedScan && wr.path !== workflows.get(workflow)) ||
      !object(wr.repository) ||
      wr.repository.full_name !== repository ||
      (!backfill && env.GITHUB_EVENT_NAME !== 'workflow_run'))
  ) {
    throw new Error('Unsupported source workflow');
  }
  const filename = 'ci-run-' + runId + '-attempt-' + attempt + '.md';
  const notes: string[] = [];
  if (recovery) {
    // A retry of the recovery workflow can already own a fallback for this exact source attempt.
    const containers = new Set([runId, Number(env.GITHUB_RUN_ID)]);
    for (const container of containers) {
      if (!positive(container)) continue;
      const listed = await listPages(
        read,
        base + container + '/artifacts?name=' + encodeURIComponent(filename),
        'artifacts',
      );
      const existing = listed.rows.find((row) => row.name === filename && row.expired === false && positive(row.id));
      if (existing) {
        const link = 'https://github.com/' + repository + '/actions/runs/' + container + '/artifacts/' + existing.id;
        return {
          filename: '',
          auditFilename: filename,
          markdown:
            'The report for source run ' +
            runId +
            ', attempt ' +
            attempt +
            ' is available. [Download the Markdown report](' +
            link +
            ')\n',
          verdict: 'existing',
        };
      }
      if (!listed.complete)
        notes.push('Artifact availability could not be fully verified. A recovery copy was prepared.');
    }
  }
  const listed = await listPages(read, base + runId + '/attempts/' + attempt + '/jobs', 'jobs');
  let jobsComplete = listed.complete;
  const jobs: CiJob[] = [];
  for (const row of listed.rows) {
    if (
      (row.run_id !== undefined && row.run_id !== runId) ||
      (row.run_attempt !== undefined && row.run_attempt !== attempt)
    ) {
      jobsComplete = false;
      continue;
    }
    if (!recovery && !upstreamJob(clean(row.name))) continue;
    try {
      jobs.push(job(row));
    } catch {
      jobsComplete = false;
    }
  }
  const eventName = clean(recovery ? wr.event : env.GITHUB_EVENT_NAME);
  const browserExpected = recovery
    ? ['QA core verification', 'Synthetic browser pilot'].includes(workflow)
    : env.QA_BROWSER_EXPECTED === 'true';
  const conclusion = recovery ? clean(wr.conclusion) || null : upstreamResult(parse(env.QA_RESULTS));
  if (!conclusion) jobsComplete = false;
  const selection = recovery
    ? browserExpected && (workflow === 'QA core verification' || eventName !== 'workflow_dispatch')
      ? 'story'
      : ''
    : clean(env.QA_SELECTION);
  let selectedCases: string[] | undefined;
  if (browserExpected && selection) {
    try {
      selectedCases = selectCases(selection, selection === 'case-ids' ? clean(inputs.case_ids) : '');
    } catch {
      jobsComplete = false;
      notes.push('The declared case selection could not be verified.');
    }
  }
  const input: CiReportInput = {
    repository,
    runId,
    attempt,
    workflow,
    sha: clean(recovery ? wr.head_sha : env.GITHUB_SHA),
    event: publicText(eventName),
    ref: publicText(recovery ? wr.head_branch : env.GITHUB_REF),
    status: 'completed',
    conclusion,
    jobs,
    jobsComplete,
    browserExpected,
    selectedCases,
    selection: ['story', 'smoke', 'regression', 'e2e', 'case-ids'].includes(selection) ? selection : undefined,
    environment: browserExpected && (recovery || env.QA_ENVIRONMENT === 'qa') ? 'qa' : undefined,
    pilot: recovery ? undefined : pilotEvidence(env.QA_OBSERVED, runId, attempt),
    rehearsal: recovery ? undefined : pilotEvidence(env.QA_REHEARSAL, runId, attempt),
    rehearsalCaseId: (
      recovery ? browserExpected && eventName !== 'workflow_dispatch' : env.QA_REHEARSAL_CASE === 'D17-C2'
    )
      ? 'D17-C2'
      : undefined,
  };
  if (!recovery && env.QA_PERSISTENCE_EXPECTED === 'true') {
    const proof = parse(env.QA_PERSISTENCE);
    const result = object(proof) && proof.sha === input.sha && proof.run === String(runId) &&
      proof.attempt === String(attempt) ? proof.result : undefined;
    let detail = 'Evidence for this commit and attempt is incomplete. Gate 2 requires a fresh paired run.';
    if (result === 'verified') {
      input.persistenceVerdict = 'passed';
      detail = 'Clean app: C2 and E1 passed. Lost save: C2 passed and E1 failed on the reopened title. The notification-only repair missed the defect and was rejected.';
    } else if (result === 'escaped') {
      detail = 'Lost guarantee: E1 accepted a lost save after the UI displayed Saved. Restore the reopened-title assertion before merging.';
      input.persistenceVerdict = 'failed';
    } else input.persistenceVerdict = 'incomplete';
    notes.push('## Gate 2 · D17 saved-title persistence\n\n' + detail);
  }
  const report = generateCiReport(input);
  notes.unshift(
    managedScan
      ? 'This report describes the GitHub-managed CodeQL scan job and step conclusions. Review code scanning alerts separately in the repository security view.'
      : recovery
        ? 'Recovered from the completed source workflow event and its job metadata. The commit and branch identify the event’s source head. Playwright, Allure and cleanup outputs are unavailable in this recovery report.'
        : 'The status and conclusion in this snapshot describe the upstream jobs. The report job and the final required check were outside that inventory.',
  );
  report.markdown += '\n' + [...new Set(notes)].join('\n\n') + '\n';
  return { ...report, auditFilename: filename };
}

async function main() {
  const mode = process.argv[2];
  if (mode !== 'normal' && mode !== 'recovery') throw new Error('Expected normal or recovery mode');
  const env = process.env;
  const event = JSON.parse(await readFile(env.GITHUB_EVENT_PATH!, 'utf8'));
  const report = await buildDelivery(mode, env, event, async (path) => {
    const response = await fetch('https://api.github.com' + path, {
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: 'Bearer ' + env.GH_TOKEN,
        'X-GitHub-Api-Version': '2022-11-28',
      },
    });
    if (!response.ok) throw new Error('GitHub metadata unavailable');
    return response.json();
  });
  if (report.filename) {
    const dest = join(env.RUNNER_TEMP!, 'qa-ci-reports');
    await mkdir(dest, { recursive: true });
    await writeFile(join(dest, report.filename), report.markdown, 'utf8');
  }
  const summary =
    Buffer.byteLength(report.markdown) < 900000
      ? report.markdown
      : 'Full job details are in the downloadable Markdown report.\n';
  await appendFile(env.GITHUB_STEP_SUMMARY!, summary);
  await appendFile(env.GITHUB_OUTPUT!, 'filename=' + report.filename + '\nverdict=' + report.verdict + '\n');
  console.log(report.auditFilename + ' verdict=' + report.verdict);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  await main();
}
