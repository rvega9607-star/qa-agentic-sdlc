import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const id = 'DRAFT-C2';
const result = spawnSync(process.execPath, [join(root, 'run.ts'), '--selection', 'case-ids',
  '--case-ids', id, '--fault-confirmation'], { cwd: root, encoding: 'utf8', timeout: 90_000, windowsHide: true });
if (result.error) throw result.error;
const summaryLine = result.stdout.split(/\r?\n/).findLast(line => line.startsWith('{"runId":'));
if (!summaryLine) throw new Error('Failure rehearsal did not finish: ' + result.stderr.slice(-1000));
const summary = JSON.parse(summaryLine);
if (result.status !== 1 || summary.testingStatus !== 1 || summary.verified !== false
  || summary.reportGatePassed !== false || !summary.discovered || !summary.clean || !summary.allureHtml
  || summary.interrupted || summary.remainingFixtures !== 0
  || JSON.stringify(summary.failedPlaywrightCases) !== JSON.stringify([id])
  || JSON.stringify(summary.failedAllureCases) !== JSON.stringify([id])) {
  throw new Error('The failure rehearsal did not produce a recorded, cleaned, blocking failure: ' + summaryLine);
}
console.log('The intentional DRAFT-C2 assertion failure blocked the pilot, appeared in both reporters, and left zero fixtures.');
