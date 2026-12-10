import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileResults, type Attempt } from '../src/health.ts';
const ids = ['A/chromium', 'B/chromium'];
const clean: Attempt[] = ids.map(id => ({ id, attempt: 0, status: 'passed' }));
test('matches case/project/attempt and both report inventories', () => {
  assert.equal(reconcileResults(ids, clean, [...clean].reverse()).healthy, true);
  assert.equal(reconcileResults(ids, clean, clean.slice(1)).healthy, false);
  assert.equal(reconcileResults(ids, [], []).healthy, false);
  assert.equal(reconcileResults([], [], []).firstPassRate, null);
});
test('surfaces a recovered failure, missing attempts and duplicate evidence', () => {
  const rows: Attempt[] = [{ id: ids[0]!, attempt: 0, status: 'failed' }, { id: ids[0]!, attempt: 1, status: 'passed' }, clean[1]!];
  const report = reconcileResults(ids, rows, rows);
  assert.equal(report.recovered, 1);
  assert.equal(report.firstPassRate, 0.5);
  assert.equal(report.healthy, false);
  assert.equal(reconcileResults(ids, clean, [...clean, clean[0]!]).healthy, false);
});
