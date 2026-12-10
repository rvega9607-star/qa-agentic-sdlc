import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { appendFile, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { startApp } from './app.ts';
import { selectCases } from './catalog.ts';
import { assessReports, inventory, playwrightRows, readAllureRows, readPlaywrightRows } from './reports.ts';

const require = createRequire(import.meta.url);
const root = dirname(fileURLToPath(import.meta.url));
const outcome = (child: ChildProcess): Promise<number> => new Promise((done, reject) => {
  child.once('error', reject);
  child.once('close', code => done(code ?? 1));
});
async function main() {
  const { values } = parseArgs({ options: {
    selection: { type: 'string', default: 'story' }, 'case-ids': { type: 'string', default: '' },
    environment: { type: 'string', default: 'qa' }, 'fault-confirmation': { type: 'boolean', default: false },
    'fault-persistence': { type: 'boolean', default: false }, 'weak-control': { type: 'boolean', default: false },
  } });
  if (values.environment !== 'qa') throw new Error('Only the synthetic QA environment is available');
  const expected = selectCases(values.selection!, values['case-ids']);
  const cli = join(dirname(require.resolve('playwright/package.json')), 'cli.js');
  const generate = require('allure-commandline') as (args: string[]) => ChildProcess;
  const storage = resolve(root, '..', '.qa-private', 'pilot');
  const dir = join(storage, randomUUID());
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const app = await startApp(values['fault-confirmation'], values['fault-persistence']);
  const pattern = '\\b(?:' + expected.join('|') + ')\\b';
  const children = new Set<ChildProcess>();
  let interrupted = false;
  function stop() {
    interrupted = true;
    for (const child of children) child.kill();
  }
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  async function runChild(child: ChildProcess) {
    children.add(child);
    try { return await outcome(child); }
    finally { children.delete(child); }
  }
  async function playwright(list: boolean) {
    const args = [cli, 'test', '--config', 'playwright.config.ts', '--grep', pattern];
    if (list) args.push('--list');
    const env = { ...process.env, PILOT_LOOPBACK: app.origin, PILOT_RUN_DIR: dir, PILOT_LISTING: list ? 'yes' : 'no',
      PILOT_WEAK_CONTROL: values['weak-control'] ? 'yes' : 'no' };
    return runChild(spawn(process.execPath, args, { cwd: root, env, stdio: 'inherit', windowsHide: true }));
  }
  let verified = false;
  let discovered = false;
  let testingStatus: number | null = null;
  let allureHtml = false;
  let reportGatePassed = false;
  let failedPlaywrightCases: string[] = [];
  let failedAllureCases: string[] = [];
  let clean = false;
  let discoveredIds: string[] | undefined;
  let pw: Awaited<ReturnType<typeof readPlaywrightRows>> | undefined;
  let allure: Awaited<ReturnType<typeof readAllureRows>> | undefined;
  async function generateAllureHtml() {
    const raw = join(dir, 'allure-results');
    if (!(await readdir(raw)).some(name => name.endsWith('-result.json'))) return false;
    const htmlDir = join(dir, 'allure-report');
    const generation = await runChild(generate(['generate', raw, '-o', htmlDir]));
    return generation === 0 && (await stat(join(htmlDir, 'index.html'))).size > 0;
  }
  try {
    const listing = await playwright(true);
    if (listing || interrupted) throw new Error('Discovery interrupted or failed');
    const found = playwrightRows(JSON.parse(await readFile(join(dir, 'discovery.json'), 'utf8')), true);
    discoveredIds = found.map(row => row.id);
    discovered = inventory(expected, found);
    if (!discovered) throw new Error('The selected and discovered cases differ');
    testingStatus = await playwright(false);
    const [pwData, allureData, html] = await Promise.allSettled([
      readPlaywrightRows(dir), readAllureRows(dir), generateAllureHtml(),
    ]);
    if (pwData.status === 'fulfilled') pw = pwData.value;
    if (allureData.status === 'fulfilled') allure = allureData.value;
    allureHtml = html.status === 'fulfilled' && html.value;
    reportGatePassed = pw !== undefined && allure !== undefined && assessReports(expected, pw, allure);
    failedPlaywrightCases = (pw ?? []).filter(row => row.status === 'failed').map(row => row.id);
    failedAllureCases = (allure ?? []).filter(row => row.status === 'failed').map(row => row.id);
    clean = expected.every(id => app.cleanupFor(id)) && app.remaining() === 0;
    verified = testingStatus === 0 && reportGatePassed && clean && allureHtml && !interrupted;
    if (!verified) throw new Error('QA pilot failed. See its private reports and cleanup evidence.');
  } finally {
    const summary = { runId: basename(dir), environment: 'qa', expected, discovered, testingStatus, allureHtml,
      reportGatePassed, failedPlaywrightCases, failedAllureCases, clean, remainingFixtures: app.remaining(), interrupted, verified };
    try { await writeFile(join(dir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n', { mode: 0o600 }); }
    finally { await app.close(); process.off('SIGTERM', stop); process.off('SIGINT', stop); }
    console.log(JSON.stringify(summary));
    console.log('Private reports:', dir);
    if (process.env.GITHUB_OUTPUT) {
      await appendFile(process.env.GITHUB_OUTPUT, 'playwright_report=.qa-private/pilot/' + basename(dir) + '/playwright.json\n');
      const publicResult = { sourceRunId: process.env.GITHUB_RUN_ID, sourceAttempt: process.env.GITHUB_RUN_ATTEMPT,
        selected: expected, discovered: discoveredIds, playwright: pw,
        allure, allureHtml, cleanupPassed: clean, remainingFixtures: summary.remainingFixtures,
        exitCode: testingStatus, interrupted };
      await appendFile(process.env.GITHUB_OUTPUT, 'pilot=' + JSON.stringify(publicResult) + '\n');
    }
  }
}

main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
