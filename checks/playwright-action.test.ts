import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

test('consumer action reports same-selection evidence, false greens and unavailable evidence', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'playwright-consumer-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cli = fileURLToPath(new URL('../actions/playwright-review/review.mjs', import.meta.url));
  const report = (status: string, message = '', title = 'saved title') => ({
    errors: [],
    suites: [
      {
        title: 'drafts.spec.ts',
        specs: [
          {
            title,
            file: 'drafts.spec.ts',
            tests: [
              {
                projectName: 'chromium',
                expectedStatus: 'passed',
                results: [{ retry: 0, status, errors: message ? [{ message }] : [] }],
              },
            ],
          },
        ],
      },
    ],
  });
  writeFileSync(join(root, 'normal'), JSON.stringify(report('passed')));
  const env = {
    ...process.env,
    GITHUB_WORKSPACE: root,
    GITHUB_STEP_SUMMARY: join(root, 'summary'),
    GITHUB_OUTPUT: join(root, 'output'),
    GITHUB_SHA: 'a'.repeat(40),
    GITHUB_RUN_ID: '10',
    GITHUB_RUN_ATTEMPT: '1',
    RUNNER_TEMP: root,
    QA_REPORT: 'normal',
    QA_OUTCOME: 'success',
    QA_DEFECT_REPORT: 'defect',
    QA_DEFECT_OUTCOME: 'failure',
    QA_TITLE: 'saved title',
    QA_MARKER: 'persisted title',
  };
  function check(decision: string, input: unknown) {
    writeFileSync(join(root, 'defect'), JSON.stringify(input));
    writeFileSync(env.GITHUB_OUTPUT, '');
    const child = spawnSync(process.execPath, [cli], { env, encoding: 'utf8' });
    assert.equal(child.status, 0, child.stderr);
    const output = readFileSync(env.GITHUB_OUTPUT, 'utf8').split(/\r?\n/);
    assert.equal(output[0], 'decision=' + decision);
    const markdown = readFileSync(output[2]!.slice('path='.length), 'utf8');
    assert.ok(markdown.includes('**' + decision + '**'));
    assert.ok(!markdown.includes('private data'));
  }
  check('pass', report('failed', 'Error: persisted title\nprivate data'));
  check('investigate', report('passed'));
  check('incomplete', report('failed', 'Error: setup\npersisted title'));
  check('incomplete', report('failed', 'Error: persisted title', 'another test'));
  const retried = report('failed', 'Error: persisted title');
  retried.suites[0]!.specs[0]!.tests[0]!.results.push({ retry: 1, status: 'passed', errors: [] });
  check('incomplete', retried);
  env.QA_REPORT = 'missing';
  check('incomplete', {});
});
