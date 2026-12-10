import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { startApp } from './app.ts';
import { selectCases, type CaseId } from './catalog.ts';
import { assessReports, inventory, playwrightRows } from './reports.ts';

test('selects exact catalog IDs and rejects malformed selections', () => {
  assert.deepEqual(selectCases('smoke'), ['DRAFT-E1']);
  assert.deepEqual(selectCases('case-ids', 'DRAFT-E1,DRAFT-C1'), ['DRAFT-C1', 'DRAFT-E1']);
  for (const ids of ['', 'DRAFT-C1,DRAFT-C1', '.*', 'DRAFT-C3']) {
    assert.throws(() => selectCases('case-ids', ids));
  }
  assert.throws(() => selectCases('story', 'DRAFT-C1'));
});

test('requires one clean Playwright and Allure result per selected case', () => {
  const ids: CaseId[] = ['DRAFT-C1'];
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
  const headers = { 'X-Pilot-Owner': randomUUID(), 'X-Pilot-Case': 'DRAFT-C1' };
  const foreign = { ...headers, 'X-Pilot-Owner': randomUUID() };
  const create = await fetch(path, { method: 'PUT', headers, body: JSON.stringify({ title: 'Example' }) });
  assert.equal(create.status, 201);
  assert.equal((await fetch(path, { headers: foreign })).status, 404);
  assert.equal((await fetch(path, { method: 'DELETE', headers: foreign })).status, 404);
  assert.equal(app.cleanupFor('DRAFT-C1'), false);
  assert.equal(app.remaining(), 1);
  assert.equal((await fetch(path, { method: 'DELETE', headers })).status, 204);
  assert.equal((await fetch(path, { headers })).status, 404);
  assert.equal(app.remaining(), 0);
  assert.equal(app.cleanupFor('DRAFT-C1'), true);
});
