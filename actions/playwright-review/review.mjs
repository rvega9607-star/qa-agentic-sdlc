import { randomUUID } from 'node:crypto';
import { appendFile, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { stripVTControlCharacters } from 'node:util';

async function loadReport(root, file) {
  if (!file || isAbsolute(file)) throw new Error('Expected workspace-relative file');
  const path = await realpath(resolve(root, file));
  const local = relative(await realpath(root), path);
  if (isAbsolute(local) || local === '..' || local.startsWith('..' + sep)) throw new Error('Outside workspace');
  const info = await stat(path);
  if (!info.isFile() || info.size > 64 * 1024 * 1024) throw new Error('Unsupported report size or type');
  return JSON.parse(await readFile(path, 'utf8'));
}

function inventory(report) {
  if (!Array.isArray(report.suites) || !Array.isArray(report.errors) || report.errors.length) throw new Error('Incomplete run');
  const rows = new Map();
  function visit(suite, ancestors) {
    const titles = [...ancestors, suite.title];
    for (const spec of suite.specs ?? []) {
      if (!spec.title || !spec.file || !spec.tests?.length) throw new Error('Incomplete spec');
      for (const test of spec.tests) {
        const key = JSON.stringify([spec.file, ...titles, spec.title, test.projectName]);
        if (rows.has(key) || !Array.isArray(test.results)) throw new Error('Ambiguous or incomplete run');
        const [first] = test.results;
        const single = test.expectedStatus === 'passed' && test.results.length === 1 && first.retry === 0;
        const status = single ? first.status : 'unclean';
        rows.set(key, { title: spec.title, status, errors: first?.errors });
      }
    }
    for (const child of suite.suites ?? []) visit(child, titles);
  }
  report.suites.forEach(suite => visit(suite, []));
  if (!rows.size) throw new Error('Empty suite');
  return rows;
}

export async function review(env) {
  let count = 0;
  try {
    const clean = inventory(await loadReport(env.GITHUB_WORKSPACE, env.QA_REPORT));
    count = clean.size;
    const result = (decision, detail) => ({ decision, detail, count });
    if (!['success', 'failure'].includes(env.QA_OUTCOME)) return result('incomplete', 'The normal run did not complete.');
    if (env.QA_OUTCOME !== 'success' || [...clean.values()].some(row => row.status !== 'passed')) {
      return result('investigate', 'The normal suite has a failure, retry, skip or expected failure.');
    }
    const pair = [env.QA_DEFECT_REPORT, env.QA_DEFECT_OUTCOME, env.QA_TITLE, env.QA_MARKER];
    if (pair.every(v => !v)) return result('pass', 'The reported suite passed on its first attempt. Repair sensitivity was unmeasured.');
    if (!pair.every(Boolean)) return result('incomplete', 'The paired check requires both outcomes, the assertion marker and a unique test title.');
    const defective = inventory(await loadReport(env.GITHUB_WORKSPACE, env.QA_DEFECT_REPORT));
    if (defective.size !== count || [...clean.keys()].some(key => !defective.has(key))) {
      return result('incomplete', 'The two runs contain different test selections.');
    }
    const target = [...defective.values()].filter(row => row.title === env.QA_TITLE);
    if (target.length !== 1) return result('incomplete', 'The selected criterion did not identify one test.');
    if (!['success', 'failure'].includes(env.QA_DEFECT_OUTCOME)) return result('incomplete', 'The defective run did not complete.');
    const [oracle] = target;
    if (oracle.status === 'passed') return result('investigate', 'The designated test missed the known defect.');
    const message = stripVTControlCharacters(oracle.errors?.[0]?.message ?? '').split(/\r?\n/, 1)[0].replace(/^Error: /, '');
    if (env.QA_DEFECT_OUTCOME !== 'failure' || oracle.status !== 'failed' || oracle.errors?.length !== 1 ||
        message !== env.QA_MARKER ||
        [...defective.values()].some(row => row !== oracle && row.status !== 'passed')) {
      return result('incomplete', 'The defective run did not isolate the expected first-attempt assertion failure.');
    }
    return result('pass', 'The normal suite passed and the designated assertion detected the known defect on its first attempt.');
  } catch {
    return { decision: 'incomplete', detail: 'A JSON report is missing, malformed, ambiguous or unavailable.', count };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const env = process.env;
  const { decision, detail, count } = await review(env);
  if (!/^[a-f0-9]{40,64}$/.test(env.GITHUB_SHA) || !/^\d+$/.test(env.GITHUB_RUN_ID) ||
      !/^\d+$/.test(env.GITHUB_RUN_ATTEMPT)) throw new Error('GitHub run identity required');
  const markdown = `# Playwright QA review\n\nRecommendation: **${decision}**. ${detail}\n\n` +
    `Reported tests: ${count}. Workflow SHA: \`${env.GITHUB_SHA}\`. Run ${env.GITHUB_RUN_ID}, attempt ${env.GITHUB_RUN_ATTEMPT}.\n`;
  const name = `playwright-review-${env.GITHUB_RUN_ID}-${env.GITHUB_RUN_ATTEMPT}-${randomUUID()}`;
  const path = join(env.RUNNER_TEMP, name + '.md');
  await writeFile(path, markdown, { flag: 'wx' });
  await appendFile(env.GITHUB_STEP_SUMMARY, markdown);
  await appendFile(env.GITHUB_OUTPUT, `decision=${decision}\nname=${name}\npath=${path}\n`);
}
