import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from './app.ts';
import { draftDetails } from '../examples/draft-tags.ts';
import { selectCases, type CaseId } from './catalog.ts';
import { allureRow, assessReports, inventory, playwrightRows, readAllureRows, readPlaywrightRows } from './reports.ts';

test('preserves each reporter independently when the other reporter is missing or malformed', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'qa-pilot-report-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, 'playwright.json'), JSON.stringify({ suites: [{ specs: [{
    file: 'drafts.spec.ts', title: 'D17-C1 rejects a blank title', tags: draftDetails('D17-C1').tag.map(tag => tag.slice(1)), tests: [{
      projectName: 'chromium', expectedStatus: 'passed', results: [{ status: 'failed', retry: 0 }],
    }],
  }] }] }));
  assert.deepEqual(await readPlaywrightRows(dir), [{ id: 'D17-C1', status: 'failed', attempt: 0 }]);
  await assert.rejects(readAllureRows(dir));
  await mkdir(join(dir, 'allure-results'));
  await writeFile(join(dir, 'playwright.json'), '{');
  await assert.rejects(readPlaywrightRows(dir));
  assert.deepEqual(await readAllureRows(dir), []);
});

test('rejects a registered case when its script loses source or suite tags', () => {
  const spec = { file: 'drafts.spec.ts', title: 'D17-E1 persists a title', tags: ['@e2e'], tests: [] };
  assert.throws(() => playwrightRows({ suites: [{ specs: [spec] }] }, true), /tags/);
  assert.deepEqual(selectCases('e2e'), ['D17-E1']);
});

test('selects exact catalog IDs and rejects malformed selections', () => {
  assert.deepEqual(selectCases('smoke'), ['D17-E1']);
  assert.deepEqual(selectCases('case-ids', 'D17-E1,D17-C1'), ['D17-C1', 'D17-E1']);
  for (const ids of ['', 'D17-C1,D17-C1', '.*', 'D17-C3']) {
    assert.throws(() => selectCases('case-ids', ids));
  }
  assert.throws(() => selectCases('story', 'D17-C1'));
});

test('requires one clean Playwright and Allure result per selected case', () => {
  const ids: CaseId[] = ['D17-C1'];
  const good = [{ id: ids[0]!, status: 'passed', attempt: 0 }];
  assert.ok(assessReports(ids, good, good));
  assert.equal(assessReports(ids, good, []), false);
  assert.equal(assessReports(ids, [...good, ...good], good), false);
  assert.equal(assessReports(ids, [{ ...good[0]!, attempt: 1 }], good), false);
  assert.equal(assessReports(ids, good, [{ ...good[0]!, status: 'failed' }]), false);
  assert.equal(inventory(ids, []), false);
  assert.throws(() => playwrightRows({ suites: [], errors: ['global error'] }));
});

test('loopback server enforces fixture ownership and verifies cleanup per case', async t => {
  const app = await startApp();
  t.after(() => app.close());
  const path = app.origin + '/api/drafts/' + randomUUID();
  const headers = { 'X-Pilot-Owner': randomUUID(), 'X-Pilot-Case': 'D17-C1' };
  const foreign = { ...headers, 'X-Pilot-Owner': randomUUID() };
  const create = await fetch(path, { method: 'PUT', headers, body: JSON.stringify({ title: 'Example' }) });
  assert.equal(create.status, 201);
  assert.equal((await fetch(path, { headers: foreign })).status, 404);
  assert.deepEqual(await (await fetch(app.origin + '/api/drafts', { headers: foreign })).json(), []);
  assert.equal((await fetch(path, { method: 'DELETE', headers: foreign })).status, 404);
  assert.equal(app.cleanupFor('D17-C1'), false);
  assert.equal(app.remaining(), 1);
  assert.equal((await fetch(path, { method: 'DELETE', headers })).status, 204);
  assert.equal((await fetch(path, { headers })).status, 404);
  assert.equal(app.remaining(), 0);
  assert.equal(app.cleanupFor('D17-C1'), true);
});

test('rejects incorrect or missing Allure attempt, project, suite and run identity', () => {
  const fixture = { name: 'D17-C2 confirms a save', status: 'passed', titlePath: ['drafts.spec.ts'], parameters: [
    { name: 'Project', value: 'chromium' }, { name: 'PilotRun', value: 'run-1' }, { name: 'PilotAttempt', value: '0' },
  ] };
  const row = allureRow(fixture, 'run-1');
  assert.equal(row.attempt, 0);
  assert.throws(() => allureRow(fixture, 'run-2'));
  assert.throws(() => allureRow({ ...fixture, titlePath: ['other.spec.ts'] }, 'run-1'));
  assert.throws(() => allureRow({ ...fixture, parameters: fixture.parameters.slice(1) }, 'run-1'));
  assert.throws(() => allureRow({ ...fixture, parameters: [...fixture.parameters, fixture.parameters[0]!] }, 'run-1'));
  const retry = allureRow({ ...fixture, parameters: fixture.parameters.map(p => p.name === 'PilotAttempt' ? { ...p, value: '1' } : p) }, 'run-1');
  assert.equal(assessReports(['D17-C2'], [row], [retry]), false);
});
