import assert from 'node:assert/strict';
import test from 'node:test';
import { renderBug, type ProductBug } from '../src/bug-report.ts';

const draft: ProductBug = {
  source: { provider: 'jira', project: 'demo', key: 'DEMO-17', revision: '7' },
  title: 'Draft editor loses the new title when the editor reopens',
  description: 'Editors must enter their changes again.',
  caseId: 'E1',
  criterion: 'AC2',
  environment: 'QA, Chromium',
  build: 'fixture-7',
  runId: 'run-8',
  preconditions: 'An editor owns a disposable draft titled Original.',
  steps: ['Change the title to Reviewed and save.', 'Reopen the draft.'],
  expected: 'The title field shows Reviewed.',
  actual: 'The title field shows Original.',
  evidence: [{ kind: 'video', privateId: 'vid-08', caption: 'Save confirmation and title after reopening.' }],
};
test('renders a reproducible private bug with the original observation and media', () => {
  const out = renderBug(draft);
  for (const text of ['## Expected', '## Actual', '2. Reopen', 'vid-08', 'DEMO-17', 'run-8'])
    assert.ok(out.includes(text));
  assert.throws(() => renderBug({ ...draft, evidence: [] }));
  assert.throws(() => renderBug({ ...draft, steps: [' '] }));
  assert.throws(() => renderBug({ ...draft, expected: draft.actual }));
  assert.throws(() =>
    renderBug({ ...draft, evidence: [{ ...draft.evidence[0]!, privateId: 'https://example.org/raw' }] }),
  );
});
