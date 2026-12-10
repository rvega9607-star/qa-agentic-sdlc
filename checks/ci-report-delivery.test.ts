import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDelivery, listPages, upstreamResult, workflows } from '../scripts/ci-report.ts';
import { cases } from '../pilot/catalog.ts';

const sha = 'a'.repeat(40);
const env = {
  GITHUB_REPOSITORY: 'demo/qa',
  GITHUB_RUN_ID: '91',
  GITHUB_RUN_ATTEMPT: '2',
  GITHUB_WORKFLOW: 'QA core verification',
  GITHUB_SHA: sha,
  GITHUB_REF: 'refs/heads/main',
  GITHUB_EVENT_NAME: 'push',
  QA_RESULTS: '["success","success","success"]',
  QA_BROWSER_EXPECTED: 'true',
  QA_REHEARSAL_CASE: 'D17-C2',
  QA_SELECTION: 'story',
  QA_ENVIRONMENT: 'qa',
};
function evidence(red = false) {
  const ids = red ? ['D17-C2'] : cases;
  const rows = ids.map((id) => ({ id, status: red ? 'failed' : 'passed', attempt: 0 }));
  return {
    sourceRunId: '91',
    sourceAttempt: '2',
    selected: ids,
    discovered: ids,
    playwright: rows,
    allure: rows,
    allureHtml: true,
    cleanupPassed: true,
    remainingFixtures: 0,
    exitCode: red ? 1 : 0,
    interrupted: false,
  };
}
const complete = (id: number, name: string) => ({
  id,
  name,
  status: 'completed',
  conclusion: 'success',
  run_id: 91,
  run_attempt: 2,
  steps: [{ number: 1, name: 'Verify report', status: 'completed', conclusion: 'success' }],
});
const source = {
  id: 91,
  run_attempt: 2,
  repository: { full_name: 'demo/qa' },
  path: '.github/workflows/qa-core.yml',
  name: 'QA core verification',
  event: 'pull_request',
  status: 'completed',
  conclusion: 'cancelled',
  head_sha: sha,
  head_branch: 'source-head',
};
const recovery = { ...env, GITHUB_RUN_ID: '199', GITHUB_EVENT_NAME: 'workflow_run' };

test('the saved-title gate requires matching commit, run and attempt in the downloadable verdict', async () => {
  const config = {
    ...env,
    QA_OBSERVED: JSON.stringify(evidence()),
    QA_REHEARSAL: JSON.stringify(evidence(true)),
    QA_PERSISTENCE_EXPECTED: 'true',
  };
  const run = (proof: object) =>
    buildDelivery('normal', { ...config, QA_PERSISTENCE: JSON.stringify(proof) }, {}, async () => ({
      total_count: 1,
      jobs: [complete(1, 'Browser')],
    }));
  const proof = { result: 'verified', attempt: '2', run: '91', sha };
  assert.equal((await run(proof)).verdict, 'passed');
  for (const stale of [{ sha: '' }, { attempt: '1' }, { run: '90' }]) {
    assert.equal((await run({ ...proof, ...stale })).verdict, 'incomplete');
  }
  const escaped = await run({ ...proof, result: 'escaped' });
  assert.equal(escaped.verdict, 'failed');
  assert.match(escaped.markdown, /Lost guarantee/);
});

test('normal report uses upstream jobs and steps from the exact attempt and separate matched browser outputs', async () => {
  const config = { ...env, QA_OBSERVED: JSON.stringify(evidence()), QA_REHEARSAL: JSON.stringify(evidence(true)) };
  const report = await buildDelivery('normal', config, {}, async (path) => {
    assert.equal(path, '/repos/demo/qa/actions/runs/91/attempts/2/jobs?per_page=100&page=1');
    const jobs = [
      complete(1, 'QA offline contracts'),
      complete(2, 'quality / QA TypeScript'),
      complete(3, 'browser / Synthetic Playwright and Allure'),
      { ...complete(4, 'report / Deliver CI run report'), status: 'in_progress', conclusion: null },
      { ...complete(5, 'QA core policy tests'), status: 'queued', conclusion: null },
      complete(6, 'quality / report'),
    ];
    return { total_count: jobs.length, jobs };
  });
  assert.equal(report.filename, 'ci-run-91-attempt-2.md');
  assert.equal(report.verdict, 'passed');
  assert.match(report.markdown, /Expected red rehearsal verified/);
  assert.match(report.markdown, /\/job\/2#step:1:1/);
  assert.doesNotMatch(report.markdown, /\/job\/[456]\b/);
});

test('missing metadata, stale browser outputs and API failures retain a nonpassing downloadable report', async () => {
  const config = { ...env, QA_OBSERVED: JSON.stringify({ ...evidence(), sourceAttempt: '1' }) };
  const unavailable = await buildDelivery('normal', config, {}, async () => {
    throw new Error('internal credential');
  });
  assert.equal(unavailable.verdict, 'incomplete');
  assert.match(unavailable.markdown, /Job inventory is incomplete/);
  assert.doesNotMatch(unavailable.markdown, /internal credential/);
  const failed = await buildDelivery('normal', { ...config, QA_RESULTS: '["failure","success"]' }, {}, async () => ({
    total_count: 1,
    jobs: [
      {
        ...complete(11, 'quality / QA TypeScript'),
        steps: [{ number: 2, name: 'Run echo private-material', status: 'completed', conclusion: 'failure' }],
      },
    ],
  }));
  assert.equal(failed.verdict, 'failed');
  assert.match(failed.markdown, /Step logs/);
  assert.doesNotMatch(failed.markdown, /private-material/);
  assert.match(failed.markdown, /Evidence is missing for this attempt/);
  assert.equal(upstreamResult(['success', 'skipped']), 'skipped');
  assert.equal(upstreamResult(['success', 'cancelled']), 'cancelled');
  assert.equal(upstreamResult(['success', 'unavailable']), null);
});

test('attempt job pagination preserves partial coverage if a later page fails or repeats', async () => {
  const first = Array.from({ length: 100 }, (_, i) => complete(i + 1, 'quality job'));
  const paths: string[] = [];
  const pages = await listPages(
    async (path) => {
      paths.push(path);
      return { total_count: 101, jobs: path.endsWith('page=1') ? first : [complete(101, 'last job')] };
    },
    '/attempts/2/jobs',
    'jobs',
  );
  assert.equal(pages.complete, true);
  assert.equal(pages.rows.length, 101);
  assert.equal(paths.length, 2);
  for (const last of [undefined, { total_count: 101, jobs: [first[0]] }]) {
    const partial = await listPages(
      async (path) => {
        if (path.endsWith('page=1')) return { total_count: 101, jobs: first };
        if (!last) throw new Error('API unavailable');
        return last;
      },
      '/attempts/2/jobs',
      'jobs',
    );
    assert.equal(partial.complete, false);
    assert.equal(partial.rows.length, 100);
  }
});

test('recovery looks up exact, unexpired artifacts through metadata without downloading them', async () => {
  const report = await buildDelivery('recovery', recovery, { workflow_run: source }, async (path) => {
    assert.match(path, /^\/repos\/demo\/qa\/actions\/runs\/91\/artifacts\?name=ci-run-91-attempt-2\.md&/);
    const artifacts = [
      { id: 511, name: 'ci-run-91-attempt-1.md', expired: false },
      { id: 512, name: 'ci-run-91-attempt-2.md', expired: true },
      { id: 513, name: 'ci-run-91-attempt-2.md', expired: false },
    ];
    return { total_count: 3, artifacts };
  });
  assert.equal(report.verdict, 'existing');
  assert.equal(report.filename, '');
  assert.match(report.markdown, /runs\/91\/artifacts\/513/);
});

test('recovery after cancellation uses completed source metadata and never fabricates Allure results', async () => {
  const read = async (path: string) => {
    if (path.includes('/artifacts?'))
      return { total_count: 1, artifacts: [{ id: 41, name: 'ci-run-91-attempt-1.md', expired: false }] };
    assert.match(path, /runs\/91\/attempts\/2\/jobs\?/);
    return { total_count: 1, jobs: [{ ...complete(31, 'QA offline contracts'), conclusion: 'cancelled' }] };
  };
  const report = await buildDelivery('recovery', recovery, { workflow_run: source }, read);
  assert.equal(report.filename, 'ci-run-91-attempt-2.md');
  assert.equal(report.verdict, 'cancelled');
  assert.match(report.markdown, /source-head/);
  assert.match(report.markdown, /Playwright, Allure and cleanup outputs are unavailable/);
  assert.doesNotMatch(report.markdown, /\/runs\/199\/attempts/);
  await assert.rejects(
    buildDelivery('recovery', recovery, { workflow_run: { ...source, path: '.github/workflows/other.yml' } }, read),
    /Unsupported/,
  );
});

test('normal and recovery workflows register the three QA sources and upload only the generated Markdown', () => {
  const workflow = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  for (const [name, path] of workflows) {
    const caller = workflow(path);
    assert.ok(caller.startsWith('name: ' + name + '\n') || caller.startsWith('name: ' + name + '\r\n'));
    assert.match(caller, /uses: \.\/\.github\/workflows\/qa-report\.yml/);
    assert.match(caller, /results: \$\{\{ toJSON\(needs\.\*\.result\) \}\}/);
  }
  const normal = workflow('.github/workflows/qa-report.yml');
  const fallback = workflow('.github/workflows/qa-report-recovery.yml');
  assert.match(
    fallback,
    /workflows: \['QA core verification', 'QA code quality', 'Synthetic browser pilot', 'CodeQL'\]/,
  );
  assert.match(fallback, /types: \[completed\]/);
  assert.match(fallback, /workflow_dispatch:/);
  assert.match(fallback, /ref: \$\{\{ github\.sha \}\}/);
  for (const wf of [normal, fallback]) {
    assert.match(wf, /actions: read/);
    assert.match(wf, /uses: actions\/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02/);
    assert.match(wf, /runner\.temp \}\}\/qa-ci-reports\/\$\{\{ steps\.build\.outputs\.filename/);
    assert.match(wf, /GITHUB_STEP_SUMMARY/);
    assert.doesNotMatch(wf, /actions\/download-artifact|contents: write|actions: write/);
  }
});

test('the CLI writes the downloadable Markdown, step summary and workflow outputs during an API outage', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'ci-report-delivery-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const eventPath = join(directory, 'event.json');
  const summaryPath = join(directory, 'summary');
  const outputsPath = join(directory, 'outputs');
  writeFileSync(eventPath, '{}');
  const mock =
    'data:text/javascript,' +
    encodeURIComponent('globalThis.fetch = async () => { throw new Error("simulated outage"); };');
  const cli = fileURLToPath(new URL('../scripts/ci-report.ts', import.meta.url));
  const result = spawnSync(process.execPath, ['--import', mock, cli, 'normal'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      ...env,
      RUNNER_TEMP: directory,
      GITHUB_EVENT_PATH: eventPath,
      GITHUB_STEP_SUMMARY: summaryPath,
      GITHUB_OUTPUT: outputsPath,
    },
  });
  assert.equal(result.status, 0, result.stderr);
  const name = 'ci-run-91-attempt-2.md';
  const markdown = readFileSync(join(directory, 'qa-ci-reports', name), 'utf8');
  assert.match(markdown, /Overall verdict: \*\*incomplete\*\*/);
  assert.equal(readFileSync(summaryPath, 'utf8'), markdown);
  assert.match(result.stdout, /ci-run-91-attempt-2\.md verdict=incomplete/);
  assert.equal(readFileSync(outputsPath, 'utf8'), 'filename=' + name + '\nverdict=incomplete\n');
});

test('provider-owned CodeQL paths identify dynamic scans with changing run names', async () => {
  const scan = { ...source, event: 'dynamic', path: 'dynamic/github-code-scanning/codeql', conclusion: 'success' };
  const read = async (path: string) =>
    path.includes('/artifacts?')
      ? { total_count: 0, artifacts: [] }
      : { total_count: 1, jobs: [complete(25, 'Analyze (javascript-typescript)')] };
  for (const name of ['PR #10', 'Push on main', 'CodeQL Setup']) {
    const report = await buildDelivery('recovery', recovery, { workflow_run: { ...scan, name } }, read);
    assert.equal(report.verdict, 'passed');
    assert.match(report.markdown, /GitHub-managed CodeQL scan/);
    assert.match(report.markdown, /Browser evidence was outside the scope/);
    assert.doesNotMatch(report.markdown, /Selected browser run|Intentional failure rehearsal/);
  }
  for (const change of [
    { name: 'CodeQL', path: '.github/workflows/codeql.yml' },
    { name: 'CodeQL', event: 'push' },
    { name: 'Recover QA run report', path: '.github/workflows/qa-report-recovery.yml' },
    { name: 'CodeQL', repository: { full_name: 'other/qa' } },
  ]) {
    await assert.rejects(
      buildDelivery('recovery', recovery, { workflow_run: { ...scan, ...change } }, read),
      /Unsupported/,
    );
  }
});

test('governed backfill validates the exact managed attempt and default branch before collecting jobs', async () => {
  const dispatchEnv = { ...recovery, GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/main' };
  const request = {
    repository: { full_name: 'demo/qa', default_branch: 'main' },
    inputs: { source_run_id: '91', source_attempt: '2' },
  };
  const scan = { ...source, name: 'PR #9', event: 'dynamic', path: 'dynamic/github-code-scanning/codeql' };
  const metadata = '/repos/demo/qa/actions/runs/91/attempts/2';
  const read = async (path: string) => {
    if (path === metadata) return scan;
    if (path.includes('/artifacts?')) return { total_count: 0, artifacts: [] };
    assert.match(path, /runs\/91\/attempts\/2\/jobs\?/);
    return { total_count: 0, jobs: [] };
  };
  assert.equal((await buildDelivery('recovery', dispatchEnv, request, read)).verdict, 'cancelled');
  for (const change of [
    { id: 92 },
    { run_attempt: 1 },
    { event: 'push' },
    { path: '.github/workflows/qa-report-recovery.yml' },
  ]) {
    await assert.rejects(
      buildDelivery('recovery', dispatchEnv, request, async () => ({ ...scan, ...change })),
      /Unverified/,
    );
  }
  await assert.rejects(
    buildDelivery('recovery', { ...dispatchEnv, GITHUB_REF: 'refs/heads/feature' }, request, read),
    /default branch/,
  );
});
