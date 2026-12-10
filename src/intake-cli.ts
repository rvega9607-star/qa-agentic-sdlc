import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { randomUUID } from 'node:crypto';
import { draftIntake, type IntakeInput, type SourceKind } from './intake.ts';

const usage = `Usage: npm run intake -- [--ado work-item.json] [--jira issue.json] [--spec spec.md ...]
                         [--primary ado|jira|spec] [--ado-ac-field field] [--jira-ac-field field]
                         [--workspace private-directory]
Repeat --spec for additional documents. Add --primary when providing both trackers.
Outputs a private JSON draft. Exit 0 = ready for review, 2 = clarification, 1 = invalid input.`;

async function main() {
  const { values } = parseArgs({ options: {
    ado: { type: 'string' }, jira: { type: 'string' }, spec: { type: 'string', multiple: true },
    primary: { type: 'string' }, 'ado-ac-field': { type: 'string' }, 'jira-ac-field': { type: 'string' },
    workspace: { type: 'string' }, help: { type: 'boolean', short: 'h' },
  } });
  if (values.help) { console.log(usage); return 0; }
  if (values.primary && !['ado','jira','spec'].includes(values.primary)) throw new Error('Unknown --primary value');
  const inputs: IntakeInput[] = [];
  for (const kind of ['ado','jira','spec'] as const) {
    const field = kind === 'ado' ? values['ado-ac-field'] : kind === 'jira' ? values['jira-ac-field'] : undefined;
    if (field && !values[kind]) throw new Error('A field override requires its ticket file');
    const files = kind === 'spec' ? values.spec ?? [] : values[kind] ? [values[kind]!] : [];
    for (const file of files) inputs.push({ kind, name: basename(file), body: await readFile(file, 'utf8'), criteriaField: field });
  }
  const draft = draftIntake(inputs, values.primary as SourceKind | undefined);
  const dir = resolve(values.workspace ?? '.', '.qa-private', 'intake');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, draft.fingerprint + '.json');
  const temp = join(dir, randomUUID() + '.tmp');
  try {
    await writeFile(temp, JSON.stringify(draft, null, 2) + '\n', { flag: 'wx', mode: 0o600, flush: true });
    await rename(temp, path);
  } finally { await rm(temp, { force: true }); }
  console.log(draft.status + ' | ' + draft.sources.length + ' source(s) | ' + draft.criteria.length + ' criterion ID(s)');
  console.log('Draft: ' + path);
  for (const question of draft.questions) console.log('- ' + question);
  return draft.questions.length ? 2 : 0;
}

try { process.exitCode = await main(); }
catch (error) {
  console.error(error instanceof Error ? error.message : 'Intake failed');
  process.exitCode = 1;
}
