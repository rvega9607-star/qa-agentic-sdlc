import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createDemo } from '../examples/headless/demo.ts';

test('CLI prepares without dispatch and reopens the signed receipt across processes', (t) => {
  const demo = createDemo();
  t.after(() => demo.close());
  const prepared = demo.run('prepare', 'DRAFT-17');
  assert.equal(prepared.code, 0);
  const { approval, receipt } = prepared.json;
  assert.equal(approval.mode, 'solo');
  assert.equal(demo.run('apply', 'DRAFT-17').code, 1);
  const wrong = demo.signature(Buffer.from('different draft').toString('base64'));
  assert.equal(demo.run('apply', 'DRAFT-17', '--signature-file', wrong).code, 1);
  assert.equal(demo.run('status', receipt).code, 1);
  const sig = demo.signature(approval.signingBytes);
  assert.deepEqual(demo.run('apply', 'DRAFT-17', '--signature-file', sig), {
    code: 0,
    json: { version: 1, command: 'apply', draftId: 'DRAFT-17', receipt, outcome: 'accepted', next: 'intake' },
  });
  assert.equal(demo.run('apply', 'DRAFT-17', '--signature-file', sig).code, 1);
  const status = demo.run('status', receipt);
  assert.equal(status.code, 0);
  assert.equal(status.json.state, 'finished');
  assert.equal(status.json.outcome, 'accepted');
  assert.deepEqual(status.json.effects, [{ id: 'read-story', state: 'applied' }]);
});

test('a completed phase needing clarification exits 2 and persists its outcome', (t) => {
  const demo = createDemo(Buffer.from('{"criteria":[]}'));
  t.after(() => demo.close());
  const { approval, receipt } = demo.run('prepare', 'DRAFT-17').json;
  const result = demo.run('apply', 'DRAFT-17', '--signature-file', demo.signature(approval.signingBytes));
  assert.equal(result.code, 2);
  assert.equal(result.json.next, 'blocked');
  assert.equal(demo.run('status', receipt).json.outcome, 'needs-clarification');
});

test('an interrupted effect can be found by the prepared receipt after the CLI exits', (t) => {
  const demo = createDemo(Buffer.from('{}'));
  t.after(() => demo.close());
  const { receipt, approval } = demo.run('prepare', 'DRAFT-17').json;
  const result = demo.run('apply', 'DRAFT-17', '--signature-file', demo.signature(approval.signingBytes));
  assert.deepEqual(result, { code: 1, json: { version: 1, error: 'apply_failed' } });
  const status = demo.run('status', receipt);
  assert.equal(status.json.state, 'reconcile');
  assert.deepEqual(status.json.effects, [{ id: 'read-story', state: 'pending' }]);
});

test('usage errors and missing deployments fail before loading a host', () => {
  const cli = fileURLToPath(new URL('../src/headless-cli.ts', import.meta.url));
  for (const [args, expected] of [
    [['prepare', 'DRAFT-17'], 'host_not_configured'],
    [['status', 'DRAFT-17'], 'invalid_arguments'],
    [['prepare', 'DRAFT-17', '--signature-file', 'file'], 'invalid_arguments'],
    [['apply', 'DRAFT-17', '--approve-all'], 'invalid_arguments'],
  ] as const) {
    const result = spawnSync(process.execPath, [cli, ...args], {
      env: { ...process.env, QA_HEADLESS_HOST: '' },
      encoding: 'utf8',
      timeout: 10_000,
    });
    assert.equal(result.status, 1);
    assert.equal(JSON.parse(result.stdout).error, expected);
  }
});
