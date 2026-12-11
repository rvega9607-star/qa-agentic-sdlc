import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { registry, headless } from '../gates.mjs';

test('an unconfigured stdio server exposes deterministic tools without protected effects', async (t) => {
  const client = new Client({ name: 'qa-reader', version: '1.0.0' });
  t.after(() => client.close());
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: [import.meta.dirname + '/../server.mjs'] }),
  );
  const tools = (await client.listTools()).tools;
  assert.deepEqual(tools.map((t) => t.name).sort(), [
    'qa_intake',
    'qa_next',
    'qa_plan',
    'qa_reconcile',
    'qa_workflows',
  ]);
  for (const tool of tools) {
    assert.equal(tool.annotations.readOnlyHint, true);
    assert.equal(tool.inputSchema.additionalProperties, false);
  }
  const call = async (name, args) => (await client.callTool({ name, arguments: args })).structuredContent;
  assert.deepEqual(await call('qa_workflows', {}), { workflows: [] });
  const example = JSON.parse(readFileSync(new URL('../../examples/story.json', import.meta.url), 'utf8'));
  const plan = { criteria: example.criteria.map((c) => c.id), requested: example.requested, cases: example.cases };
  delete plan.cases[0].automationScore;
  assert.deepEqual(
    (await call('qa_plan', plan)).scores.map((c) => c.score),
    [90, 90, 100],
  );
  plan.criteria.push('absent');
  assert.equal((await call('qa_plan', plan)).status, 'invalid');
  const body = readFileSync(new URL('../../examples/intake/spec.md', import.meta.url), 'utf8');
  assert.equal((await call('qa_intake', { sources: [{ kind: 'spec', name: 'spec.md', body }] })).criteria.length, 2);
  assert.equal((await call('qa_next', { phase: 'merge', outcome: 'accepted' })).next, 'final-local');
  const rows = [
    { id: 'A', attempt: 0, status: 'passed' },
    { id: 'B', attempt: 0, status: 'failed' },
    { id: 'B', attempt: 1, status: 'passed' },
  ];
  const report = await call('qa_reconcile', { expected: ['A', 'B', 'C'], playwright: rows, allure: rows });
  assert.equal(report.recovered, 1);
  assert.equal(report.firstPassRate, 1 / 3);
  assert.deepEqual(report.issues, ['not-clean:B', 'missing:C']);
  assert.equal(
    (await client.callTool({ name: 'qa_next', arguments: { phase: 'ci', outcome: 'accepted', signature: 'fake' } }))
      .isError,
    true,
  );
});

test('the registry isolates identities, token permissions, streams and controller checkpoints', async () => {
  const snapshot = { phase: 'foundation', stage: 'new', revision: 0, feedback: [] };
  let cycles = 0;
  const gate = headless({
    project: 'project',
    stream: 'story',
    issue: 17,
    state: { load: () => snapshot },
    withControllerLock: (work) => work(),
    run: () => cycles++,
  });
  const staff = new Map([['issue-17', 'execute']]);
  const grants = new Map([['staff', staff]]);
  const bindings = new Map([['issue-17', gate]]);
  assert.throws(() => registry(new Map([...bindings, ['duplicate', gate]]), grants), /duplicate/);
  const authorize = registry(bindings, grants);
  assert.deepEqual(authorize({ subject: 'other', execute: true }).list(), []);
  await assert.rejects(authorize({ subject: 'staff', execute: false }).invoke('issue-17', 'sync', 'fake'));
  const session = authorize({ subject: 'staff', execute: true });
  const first = await session.invoke('issue-17', 'status');
  await assert.rejects(session.invoke('issue-17', 'apply', first.expected));
  snapshot.cursor = 9;
  assert.equal((await session.invoke('issue-17', 'sync', first.expected)).status, 'stale-preview');
  const current = await session.invoke('issue-17', 'status');
  staff.clear();
  await assert.rejects(session.invoke('issue-17', 'sync', current.expected));
  assert.equal(cycles, 0);
});
