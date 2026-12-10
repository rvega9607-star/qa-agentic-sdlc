import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { renderSummary } from '../scripts/pr-summary.ts';

const template = readFileSync(new URL('../.github/pull_request_template.md', import.meta.url), 'utf8');
const body = template.replace(
  /<!-- (?:Summarize|Identify|Explain|Describe|Report|Give) ([^\n]*) -->/g,
  'Reviewed evidence: $1',
);

test('renders the delivery comment from the PR template and preserves reproducible Markdown', () => {
  const run = body.replace(
    '## Agent contribution',
    '\n\n```sh\nnode --test checks/pr-summary.test.ts\n```\n\n## Agent contribution',
  );
  const summary = renderSummary(run.replaceAll('\n', '\r\n'));
  assert.ok(summary.startsWith('<!-- qa-agentic:pr-summary:v1 -->'));
  assert.ok(summary.includes('`AB#<ID>`') && summary.includes('```sh\nnode --test'));
  assert.ok(!summary.includes('Agent contribution') && !summary.includes('<!-- Use'));
  assert.equal(renderSummary(summary), summary);
});

test('accepts real work item syntax and rejects missing or malformed references', () => {
  assert.ok(renderSummary(body.replace('`AB#<ID>`', 'AB#123')).includes('AB#123'));
  for (const value of ['#21', 'AB#', 'AB#123invalid', 'AB#0']) {
    assert.throws(() => renderSummary(body.replace('`AB#<ID>`', value)), /Azure Boards/);
  }
});

test('rejects empty, missing or repeated sections including headings supplied only inside a code example', () => {
  assert.throws(() => renderSummary(template), /Description/);
  assert.throws(() => renderSummary(body.replace('## Why', '## Context')), /Why/);
  assert.throws(() => renderSummary(body + '\n## Results\nPassed'), /Duplicate/);
  assert.throws(() => renderSummary(body.replace('## What', '```md\n## What\n```')), /What/);
});

test('accepts a bracketed primary work item and a title with an observable change', () => {
  const actual = body.replace('`AB#<ID>`', 'AB#12, AB#123');
  assert.equal(renderSummary(actual, '[AB#12] Preserve draft titles'), renderSummary(actual));
  assert.equal(renderSummary(body, '[AB#<ID>] Preserve draft titles'), renderSummary(body));
  assert.throws(() => renderSummary(actual, '[AB#123] Preserve draft titles'), /primary/);
  assert.throws(() => renderSummary(actual, '[AB#<ID>] Preserve draft titles'), /primary/);
  assert.throws(() => renderSummary(body, '[AB#12] Preserve draft titles'), /primary/);
});

test('rejects missing, misplaced or malformed PR title prefixes and an empty description', () => {
  const actual = body.replace('`AB#<ID>`', 'AB#12');
  for (const title of [
    '',
    'AB#12 Save draft',
    'Save draft [AB#12]',
    ' [AB#12] Save draft',
    '[AB#0] Save draft',
    '[AB#012] Save draft',
    '[AB#12]Save draft',
    '[AB#12]   ',
    '[AB#12] Save\ndraft',
  ]) {
    assert.throws(() => renderSummary(actual, title), /Start the PR title/);
  }
});
