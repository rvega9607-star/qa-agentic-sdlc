import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { draftIntake, prepareStorySnapshot, type SourceKind, type IntakeInput } from '../src/intake.ts';
const pathFor = (kind: SourceKind) => 'examples/intake/' + (kind === 'spec' ? 'spec.md' : kind + '.json');
function fixture(kind: SourceKind): IntakeInput {
  return { kind, name: basename(pathFor(kind)), body: readFileSync(pathFor(kind), 'utf8') };
}
const combinations: SourceKind[][] = [
  ['ado'],
  ['jira'],
  ['spec'],
  ['ado', 'spec'],
  ['jira', 'spec'],
  ['ado', 'jira'],
  ['ado', 'jira', 'spec'],
];
for (const kinds of combinations) {
  test('normalizes and traces ' + kinds.join(' + '), () => {
    const primary = kinds.includes('ado') && kinds.includes('jira') ? 'ado' : undefined;
    const result = draftIntake(kinds.map(fixture), primary);
    assert.equal(result.status, 'ready-for-review');
    assert.deepEqual(
      result.criteria.map((c) => c.id),
      ['AC-1', 'AC-2'],
    );
    assert.deepEqual(
      result.criteria.map((c) => c.variants.length),
      [1, 1],
    );
    assert.equal(result.criteria[0]!.variants[0]!.sources.length, kinds.length);
  });
}
test('requires an explicit authority for two trackers and blocks disagreement even after one is chosen', () => {
  assert.equal(draftIntake([fixture('jira'), fixture('ado')]).status, 'needs-clarification');
  const spec = fixture('spec');
  spec.body = spec.body.replace('displays Saved', 'displays Pending');
  const result = draftIntake([fixture('jira'), spec], 'spec');
  assert.equal(result.status, 'needs-clarification');
  assert.equal(result.criteria[0]!.variants.length, 2);
});
test('reads custom fields and preserves inline ADF text boundaries', () => {
  const jira = fixture('jira');
  const issue = JSON.parse(jira.body);
  issue.fields.customfield_10001 = {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'AC-3: Show ' },
          { type: 'text', text: 'Saved', marks: [{ type: 'strong' }] },
        ],
      },
    ],
  };
  jira.body = JSON.stringify(issue);
  jira.criteriaField = 'customfield_10001';
  assert.equal(draftIntake([jira]).criteria[0]!.variants[0]!.text, 'Show Saved');
  const ado = fixture('ado');
  const work = JSON.parse(ado.body);
  work.fields['Custom.AC'] = '<p>AC-4: Reopen the draft.</p>';
  assert.equal(
    draftIntake([{ ...ado, body: JSON.stringify(work), criteriaField: 'Custom.AC' }]).criteria[0]!.id,
    'AC-4',
  );
  assert.throws(() => draftIntake([{ ...jira, criteriaField: 'absent' }]), /field is missing/);
});
test('keeps context-only tickets, flags missing criteria and placeholders, and ignores fenced examples', () => {
  const jira = fixture('jira');
  const issue = JSON.parse(jira.body);
  issue.fields.description = 'Save drafts for the editor.';
  jira.body = JSON.stringify(issue);
  assert.equal(draftIntake([jira]).status, 'needs-clarification');
  assert.equal(draftIntake([jira, fixture('spec')]).status, 'ready-for-review');
  const body =
    '# Example\n\n**Acceptance Scenarios**:\n\n1. **Given** an editor, **When** saving, **Then** show confirmation.\n\n## Notes\n~~~\nAC-99: This is sample code.\n~~~';
  assert.equal(draftIntake([{ kind: 'spec', name: 'doc.md', body }]).criteria.length, 1);
  assert.equal(
    draftIntake([{ kind: 'spec', name: 'doc.md', body: '## Acceptance criteria\n- AC1: TBD' }]).status,
    'needs-clarification',
  );
});
function adoCriterion(markup: string) {
  const ado = fixture('ado');
  const work = JSON.parse(ado.body);
  work.fields['Microsoft.VSTS.Common.AcceptanceCriteria'] = markup;
  return draftIntake([{ ...ado, body: JSON.stringify(work) }]);
}
test('reads ADO list text and ignores attributes, including quoted delimiters', () => {
  const result = adoCriterion(
    '<DIV><ul><li title="1 > 0">AC-1: Display <strong>A &amp; B</strong> if 1 < 2.</li></ul><br/>AC-2: Continue.</DIV>',
  );
  assert.deepEqual(
    result.criteria.map((c) => c.variants[0]!.text),
    ['Display A & B if 1 < 2.', 'Continue.'],
  );
});
test('rejects unsupported or incomplete ADO markup before creating a draft', () => {
  for (const markup of [
    '<widget>AC-1: Save.</widget>',
    '<strong>AC-1: Save.',
    '<p title="unfinished>AC-1: Save.</p>',
    '<p>AC-1: Save.</div>',
  ]) {
    assert.throws(() => adoCriterion(markup), /Unsupported ADO rich text/);
  }
});
test('keeps two independently reviewable criteria and source locators across ADO, Jira and Markdown', () => {
  const editor = 'Editors can save drafts.';
  const viewer = 'Viewers can read drafts.';
  const ado = fixture('ado');
  const work = JSON.parse(ado.body);
  const markup = '<div><p>Editors can <strong>save</strong> drafts.</p><p>Viewers can read drafts.</p></div>';
  work.fields['Custom.Criteria'] = markup;
  ado.criteriaField = 'Custom.Criteria';
  ado.body = JSON.stringify(work);
  const jira = fixture('jira');
  const issue = JSON.parse(jira.body);
  issue.fields.customfield_101 = {
    type: 'doc',
    content: [editor, viewer].map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })),
  };
  jira.criteriaField = 'customfield_101';
  jira.body = JSON.stringify(issue);
  const spec: IntakeInput = {
    kind: 'spec',
    name: 'roles.md',
    body: '## Acceptance criteria\r\nEditors can save\r\ndrafts.\r\n\r\nViewers can read drafts.',
  };
  const draft = draftIntake([ado, jira, spec], 'jira');
  assert.equal(draft.status, 'ready-for-review');
  assert.deepEqual(
    draft.criteria.map((c) => c.variants.map((v) => v.text)),
    [[editor], [viewer]],
  );
  for (const [i, c] of draft.criteria.entries()) {
    const variant = c.variants[0]!;
    assert.deepEqual(variant.sources, ['ado:17', 'jira:DEMO-17', 'spec:roles.md']);
    assert.deepEqual(
      variant.locations.map((l) => l.locator),
      [
        '/fields/Custom.Criteria#offset=' + markup.indexOf(i === 0 ? 'Editors' : 'Viewers'),
        '/fields/customfield_101/content/' + i,
        i === 0 ? 'L2' : 'L5',
      ],
    );
  }
  const decisions = draft.criteria.map(({ id }) => ({
    id,
    oracle: 'Check this role independently',
    risk: 'medium' as const,
  }));
  const details = { project: 'demo', feature: 'roles', actors: ['editor', 'viewer'], criteria: decisions };
  assert.equal(prepareStorySnapshot(draft, details).criteria.length, 2);
  assert.throws(() => prepareStorySnapshot(draft, { ...details, criteria: decisions.slice(0, 1) }), /every criterion/);
});
test('preserves rich-text lists, continuations and separate sibling items', () => {
  const html = adoCriterion('<ul><li><p>When an editor</p><p>opens a draft.</p></li><li>View the title.</li></ul>');
  const jira = fixture('jira');
  const issue = JSON.parse(jira.body);
  const p = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
  issue.fields['custom/with~marks'] = {
    type: 'doc',
    content: [
      {
        type: 'bulletList',
        content: [
          { type: 'listItem', content: [p('When an editor'), p('opens a draft.')] },
          { type: 'listItem', content: [p('View the title.')] },
        ],
      },
    ],
  };
  const adf = draftIntake([{ ...jira, criteriaField: 'custom/with~marks', body: JSON.stringify(issue) }]);
  for (const draft of [html, adf]) {
    assert.equal(draft.status, 'ready-for-review');
    assert.deepEqual(
      draft.criteria.map((c) => c.variants[0]!.text),
      ['When an editor opens a draft.', 'View the title.'],
    );
  }
  assert.equal(
    adf.criteria[0]!.variants[0]!.locations[0]!.locator,
    '/fields/custom~1with~0marks/content/0/content/0/content/0',
  );
});
test('requests owner clarification for sentence boundaries on unmarked consecutive lines', () => {
  const draft = draftIntake([
    {
      kind: 'spec',
      name: 'ambiguous.md',
      body: '## Acceptance criteria\nEditors can save drafts.\nViewers can read drafts.',
    },
  ]);
  assert.equal(draft.status, 'needs-clarification');
  assert.match(draft.questions.join(' '), /spec:ambiguous.md.+L3/);
  assert.throws(
    () => prepareStorySnapshot(draft, { project: 'demo', feature: 'roles', actors: ['user'], criteria: [] }),
    /unresolved questions/,
  );
});
test('retains markdown list continuations, literal identifiers and plain ADO field line numbers', () => {
  const spec = draftIntake([
    {
      kind: 'spec',
      name: 'wrap.md',
      body: '## Acceptance criteria\n- **AC-1:** Record __complete__ status\n\n  in user__status.\n- AC-2: Reopen.',
    },
  ]);
  assert.deepEqual(
    spec.criteria.map((c) => c.variants[0]!.text),
    ['Record complete status in user__status.', 'Reopen.'],
  );
  const ado = adoCriterion('\r\nAC-1: Save A &amp; B.');
  assert.equal(ado.criteria[0]!.variants[0]!.text, 'Save A & B.');
  assert.match(ado.criteria[0]!.variants[0]!.locations[0]!.locator, /#L2$/);
});
test('fingerprints the whole source and produces the existing snapshot contract only with reviewed oracles', () => {
  const a = fixture('ado');
  const result = draftIntake([a]);
  assert.notEqual(draftIntake([{ ...a, body: a.body + '\n' }]).fingerprint, result.fingerprint);
  const details = {
    project: 'demo',
    feature: 'drafts',
    actors: ['editor'],
    criteria: result.criteria.map((c) => ({ id: c.id, oracle: 'Check visible saved state', risk: 'medium' as const })),
  };
  assert.equal(prepareStorySnapshot(result, details).contentHash, result.fingerprint);
  assert.throws(() => prepareStorySnapshot(result, { ...details, criteria: [] }), /every criterion/);
  assert.throws(() => prepareStorySnapshot({ ...result, primary: 'jira' }, details), /current draft/);
});
test('CLI persists private, deterministic drafts and exposes distinct exit codes', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'qa-intake-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const args = ['src/intake-cli.ts', '--workspace', dir];
  for (let i = 0; i < 2; i++)
    execFileSync(process.execPath, [...args, '--jira', pathFor('jira'), '--spec', pathFor('spec')]);
  const target = join(dir, '.qa-private', 'intake');
  const files = readdirSync(target);
  assert.equal(files.length, 1);
  assert.equal(JSON.parse(readFileSync(join(target, files[0]!), 'utf8')).status, 'ready-for-review');
  const ambiguous = spawnSync(process.execPath, [...args, '--ado', pathFor('ado'), '--jira', pathFor('jira')]);
  assert.equal(ambiguous.status, 2);
  assert.equal(spawnSync(process.execPath, args).status, 1);
  assert.equal(spawnSync(process.execPath, [...args, '--help']).status, 0);
});
