import assert from 'node:assert/strict';
import test from 'node:test';
import { caseDetails, type CoverageProfile } from '../src/case-tags.ts';

test('preserves provider IDs and classifies by journey, criticality and change risk', () => {
  const source = { provider: 'ado', project: 'demo', key: 'PRU 42/1', revision: '9' };
  const profile: CoverageProfile = {
    journey: 'focused',
    criticality: 'high',
    corePath: false,
    regressionRisk: 'low',
    guardsDefect: false,
  };
  const details = caseDetails(source, 'C 1', profile);
  assert.deepEqual(details.tag, ['@source:PRU%2042%2F1', '@case:C%201']);
  assert.deepEqual(JSON.parse(details.annotation.description), source);
  assert.deepEqual(
    caseDetails(source, 'C 1', { ...profile, journey: 'end-to-end', corePath: true, guardsDefect: true }).tag.slice(2),
    ['@e2e', '@smoke', '@regression'],
  );
  assert.throws(() => caseDetails({ ...source, key: '' }, 'C1', profile));
});

test('rejects stale source revisions, manual-only scripts and missing approved scripts in discovery', async () => {
  const { verifyScriptTags } = await import('../src/case-tags.ts');
  const record = {
    caseId: 'S1',
    source: { provider: 'jira', project: 'D', key: 'D-1', revision: '3' },
    profile: {
      criticality: 'high' as const,
      corePath: true,
      journey: 'end-to-end' as const,
      regressionRisk: 'medium' as const,
      guardsDefect: false,
    },
  };
  const details = caseDetails(record.source, record.caseId, record.profile);
  const spec = {
    tags: details.tag.map((t) => t.slice(1)),
    tests: [{ projectName: 'chromium', annotations: [details.annotation] }],
  };
  const discovery = { suites: [{ specs: [spec] }], errors: [] };
  verifyScriptTags([record], discovery);
  assert.throws(() => verifyScriptTags([{ ...record, caseId: 'different' }], discovery));
  assert.throws(() => verifyScriptTags([record, { ...record, caseId: 'missing' }], discovery));
  assert.throws(() => verifyScriptTags([{ ...record, source: { ...record.source, revision: '4' } }], discovery));
});
