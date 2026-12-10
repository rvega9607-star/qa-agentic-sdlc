import { spawnSync } from 'node:child_process';
import { appendFile, readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { reportRows, inventory } from './reports.ts';
import type { CaseId } from './catalog.ts';

const selection: CaseId[] = ['D17-C2', 'D17-E1'];
const root = import.meta.dirname;
const marker = 'D17 persisted title after reopening';

// A setup error or an unrelated red test cannot establish that the oracle detected the defect.
async function persistenceAssertion(dir: string) {
  const folder = join(dir, 'allure-results');
  for (const file of await readdir(folder)) {
    if (!file.endsWith('-result.json')) continue;
    const row = JSON.parse(await readFile(join(folder, file), 'utf8'));
    if (row.name?.startsWith('D17-E1 ') && row.status === 'failed') {
      const error = row.statusDetails?.message;
      return typeof error === 'string' && error.includes(marker) &&
        error.includes('Release candidate') && error.includes('Example ');
    }
  }
  return false;
}

async function observe(flags: string[]) {
  const child = spawnSync(process.execPath, [join(root, 'run.ts'), '--selection', 'case-ids',
    '--case-ids', selection.join(','), ...flags], { cwd: root, encoding: 'utf8', timeout: 120_000,
    windowsHide: true, env: { ...process.env, GITHUB_OUTPUT: '' } });
  if (child.error) throw child.error;
  const line = child.stdout.split(/\r?\n/).findLast(value => value.startsWith('{"runId":'));
  if (!line) throw new Error('Missing browser run record');
  const s = JSON.parse(line);
  if (!/^[a-f0-9-]{36}$/.test(s.runId) || !s.discovered || !s.allureHtml || !s.clean ||
    s.remainingFixtures !== 0 || s.interrupted || ![0, 1].includes(s.testingStatus) ||
    child.status !== s.testingStatus) throw new Error('Incomplete browser execution or cleanup');
  const dir = resolve(root, '..', '.qa-private', 'pilot', s.runId);
  const { playwright, allure } = await reportRows(dir);
  if (![playwright, allure].every(rows => inventory(selection, rows) && rows.every(row => row.attempt === 0))) {
    throw new Error('Missing or repeated first-attempt evidence');
  }
  for (const id of selection) {
    if (playwright.find(r => r.id === id)?.status !== allure.find(r => r.id === id)?.status) {
      throw new Error('Playwright and Allure disagree');
    }
  }
  const status = (id: CaseId) => playwright.find(r => r.id === id)!.status;
  if (status('D17-C2') !== 'passed') throw new Error('Save notification control failed');
  if (s.verified === true && s.testingStatus === 0 && status('D17-E1') === 'passed') return 'green';
  if (s.testingStatus === 1 && status('D17-E1') === 'failed' && await persistenceAssertion(dir)) return 'detected';
  throw new Error('The persistence assertion did not produce usable evidence');
}

let result = 'incomplete';
try {
  if (await observe([]) !== 'green') throw new Error('Clean application control failed');
  const candidate = await observe(['--fault-persistence']);
  const weak = await observe(['--fault-persistence', '--weak-control']);
  if (weak !== 'green') throw new Error('Weak repair control should have missed the defect');
  result = candidate === 'detected' ? 'verified' : 'escaped';
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Unable to verify repair');
}
const proof = { result, sha: process.env.GITHUB_SHA, run: process.env.GITHUB_RUN_ID,
  attempt: process.env.GITHUB_RUN_ATTEMPT };
if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, 'proof=' + JSON.stringify(proof) + '\n');
console.log('D17 save persistence repair gate: ' + result);
if (result !== 'verified') process.exitCode = 1;
