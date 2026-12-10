import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { contributionChanges } from '../scripts/pr-contribution.ts';

const template = readFileSync(new URL('../.github/pull_request_template.md', import.meta.url), 'utf8');
function select(...labels: string[]) {
  return labels.reduce((body, label) => body.replace('- [ ] `' + label + '`', '- [x] `' + label + '`'), template);
}

test('uses both template checkboxes and updates only the two managed labels', () => {
  assert.deepEqual(contributionChanges(select('agent-authored'), ['bug', 'agent-assisted']), {
    add: ['agent-authored'],
    remove: ['agent-assisted'],
  });
  assert.deepEqual(contributionChanges(select('agent-assisted').replaceAll('\n', '\r\n'), ['enhancement']), {
    add: ['agent-assisted'],
    remove: [],
  });
  assert.deepEqual(contributionChanges(select('agent-authored', 'agent-assisted'), ['agent-authored']), {
    add: ['agent-assisted'],
    remove: [],
  });
  assert.deepEqual(contributionChanges(template, ['documentation', 'agent-authored']), {
    add: [],
    remove: ['agent-authored'],
  });
});

test('preserves manual labels on older PRs and makes repeat deliveries a no-op', () => {
  const unchanged = { add: [], remove: [] };
  assert.deepEqual(contributionChanges(null, ['agent-authored']), unchanged);
  const example = ['```markdown', select('agent-assisted'), '```'].join('\n');
  assert.deepEqual(contributionChanges(example, ['agent-authored']), unchanged);
  assert.deepEqual(contributionChanges(example + '\n' + select('agent-authored'), ['agent-authored']), unchanged);
  assert.deepEqual(contributionChanges('Mentions `agent-assisted` in prose.', ['agent-authored']), unchanged);
  assert.deepEqual(contributionChanges(select('agent-assisted'), ['agent-assisted', 'bug']), unchanged);
});
