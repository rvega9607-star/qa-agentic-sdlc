import { readFile, readdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { caseFromTitle, type CaseId } from './catalog.ts';
import { draftDetails } from '../examples/draft-tags.ts';

type PwTest = { projectName: string; results: { status: string; retry: number }[]; expectedStatus: string };
type Suite = { suites?: Suite[]; specs?: { title: string; file: string; tags?: string[]; tests: PwTest[] }[] };
type Row = { id: CaseId; status: string; attempt: number };
type JsonReport = { suites: Suite[]; errors?: unknown[] };

export function playwrightRows(report: JsonReport, discovery = false): Row[] {
  if (!Array.isArray(report.suites) || report.errors?.length) throw new Error('Playwright reported a global error or invalid suite');
  const rows: Row[] = [];
  function visit(suite: Suite) {
    for (const spec of suite.specs ?? []) {
      const id = caseFromTitle(spec.title);
      // Playwright JSON serializes test tags without the leading @.
      const required = draftDetails(id).tag.map(tag => tag.slice(1));
      if (!Array.isArray(spec.tags) || spec.tags.length !== required.length || !required.every(t => spec.tags!.includes(t))) {
        throw new Error('Case tags differ from the approved catalog for ' + id);
      }
      if (spec.file !== 'drafts.spec.ts') throw new Error('Unexpected Playwright spec for ' + id);
      for (const test of spec.tests) {
        if (test.projectName !== 'chromium' || test.expectedStatus !== 'passed') {
          throw new Error('Unexpected project, skip or expected failure in ' + id);
        }
        if (discovery) rows.push({ id, status: 'listed', attempt: 0 });
        else for (const attempt of test.results) rows.push({ id, status: attempt.status, attempt: attempt.retry });
      }
    }
    for (const child of suite.suites ?? []) visit(child);
  }
  report.suites.forEach(visit);
  return rows;
}

type AllureResult = { name: string; status: string; titlePath: string[]; parameters: { name: string; value: string }[] };

export function allureRow(result: AllureResult, runId: string): Row {
  const id = caseFromTitle(result.name);
  if (!Array.isArray(result.titlePath) || result.titlePath.length !== 1 || result.titlePath[0] !== 'drafts.spec.ts'
    || !Array.isArray(result.parameters)) throw new Error('Unexpected Allure suite for ' + id);
  function one(name: string): string {
    const matches = result.parameters.filter(parameter => parameter.name === name);
    if (matches.length !== 1 || typeof matches[0]?.value !== 'string') throw new Error('Missing or ambiguous ' + name + ' for ' + id);
    return matches[0].value;
  }
  const attempt = one('PilotAttempt');
  if (one('Project') !== 'chromium' || one('PilotRun') !== runId || !/^(0|[1-9]\d*)$/.test(attempt)) {
    throw new Error('Allure provenance mismatch for ' + id);
  }
  return { id, status: result.status, attempt: Number(attempt) };
}

export async function readPlaywrightRows(dir: string): Promise<Row[]> {
  return playwrightRows(JSON.parse(await readFile(join(dir, 'playwright.json'), 'utf8')));
}

export async function readAllureRows(dir: string): Promise<Row[]> {
  const raw = join(dir, 'allure-results');
  const allure: Row[] = [];
  for (const file of await readdir(raw)) {
    if (!file.endsWith('-result.json')) continue;
    const result = JSON.parse(await readFile(join(raw, file), 'utf8'));
    allure.push(allureRow(result, basename(dir)));
  }
  return allure;
}

export async function reportRows(dir: string): Promise<{ playwright: Row[]; allure: Row[] }> {
  const [playwright, allure] = await Promise.all([readPlaywrightRows(dir), readAllureRows(dir)]);
  return { playwright, allure };
}

export function inventory(expected: readonly CaseId[], rows: Row[]) {
  return expected.length === rows.length && expected.every(id => rows.filter(row => row.id === id).length === 1);
}

export function assessReports(expected: CaseId[], playwright: Row[], allure: Row[]) {
  if (!inventory(expected, playwright) || !inventory(expected, allure)) return false;
  return expected.every(id => {
    const test = playwright.find(row => row.id === id)!;
    const evidence = allure.find(row => row.id === id)!;
    return test.attempt === 0 && evidence.attempt === 0 && test.status === 'passed' && evidence.status === 'passed';
  });
}
