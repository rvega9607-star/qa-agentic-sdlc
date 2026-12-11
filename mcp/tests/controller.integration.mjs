// Opt in with a reviewed headless checkout and its pinned core submodule.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { mock } from 'node:test';
import { openController } from '../controller.mjs';
import { pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { makeServer } from '../tools.mjs';
import { headless, registry } from '../gates.mjs';

if (!process.argv[2]) throw new Error('Pass the reviewed headless checkout');
const { sandbox } = await import(pathToFileURL(resolve(process.argv[2], 'examples/harness.mjs')).href);
const h = sandbox();
const gate = headless({
  project: 'demo',
  stream: 'demo/DRAFT-17',
  issue: 17,
  state: h.state,
  run: h.run,
  withControllerLock: (work) => work(),
});
const access = registry(new Map([['story', gate]]), new Map([['qa', new Map([['story', 'execute']])]]));
const server = makeServer(access({ subject: 'qa', execute: true }));
const client = new Client({ name: 'qa-headless-test', version: '1.0.0' });
const [a, b] = InMemoryTransport.createLinkedPair();
try {
  await server.connect(b);
  await client.connect(a);
  const tools = (await client.listTools()).tools;
  assert.ok(!tools.some((t) => t.name === 'qa_apply_gate'));
  assert.equal(tools.find((t) => t.name === 'qa_sync_issue').annotations.readOnlyHint, false);
  const call = (name, args = {}) => client.callTool({ name, arguments: { workflow: 'story', ...args } });
  const status = async () => (await call('qa_gate_status')).structuredContent;
  const sync = async () => (await call('qa_sync_issue', { expected: (await status()).expected })).structuredContent;
  const first = await sync();
  assert.equal(first.stage, 'review');
  assert.equal(
    (await call('qa_sync_issue', { expected: first.expected, comment: '/approve foundation r1' })).isError,
    true,
  );
  h.add('/approve foundation r1', 88); // not enrolled
  assert.equal((await sync()).stage, 'review');
  h.add('/changes foundation r1 private-feedback-sentinel');
  const changes = await sync();
  assert.equal(changes.stage, 'changes');
  assert.doesNotMatch(JSON.stringify(changes), /sentinel|reviewUrl|nonce|signature/);
  h.revise();
  assert.equal((await sync()).revision, 2);
  h.add('/approve foundation r1');
  assert.equal((await sync()).stage, 'review');
  h.add('/approve foundation r2');
  assert.equal((await sync()).stage, 'armed');
  // Simulate the independent owner's signing service outside the MCP request.
  await h.approve();
  const result = await sync();
  assert.equal(result.phase, 'intake');
  assert.equal(result.stage, 'new');
  console.log('Headless MCP passed: feedback, stale approval, fresh comment, external signature, intake.');
} finally {
  await client.close();
  await server.close();
  h.close();
}

// Exercise the deployment loader with the pinned GitHub class, State and tick.
// Substitute only the protected project module and the GitHub API boundary.
const root = resolve(process.argv[2]);
const { GitHub } = await import(pathToFileURL(resolve(root, 'src/github.mjs')).href);
const fixture = sandbox();
const directory = mkdtempSync(resolve(tmpdir(), 'qa-controller-'));
const projectModule = resolve(directory, 'fixture.mjs');
let controller;
try {
  writeFileSync(projectModule, 'export const openProject = (config) => config.fixture;');
  const posts = [];
  mock.method(GitHub.prototype, 'request', async (path, body) => {
    if (path === '') return { id: 123 };
    if (path === '/issues/17') return { number: 17, state: 'open' };
    if (path === '/issues/17/comments?per_page=100&page=1') return [];
    if (path === '/issues/17/comments') return { id: posts.push(body) };
    throw new Error('Unexpected request');
  });
  const config = {
    repo: 'example/project',
    repositoryId: 123,
    appId: 456,
    installationId: 789,
    privateKeyFile: resolve(directory, 'unused.pem'),
    projectModule,
    stateDirectory: directory,
    reviewOrigin: 'https://review.example.test',
    issues: { 17: { project: 'demo', stream: 'demo/DRAFT-17', reviewers: [7] } },
    fixture: { ...fixture.project, close() {} },
  };
  await assert.rejects(openController(root, { ...config, repositoryId: 999 }), /Repository changed/);
  controller = await openController(root, config);
  const bound = controller.bindings.get('issue-17');
  const initial = await bound.status();
  assert.equal(initial.stage, 'new');
  assert.equal((await bound.sync(initial.expected)).stage, 'review');
  assert.equal((await bound.sync(initial.expected)).status, 'stale-preview');
  assert.equal(posts.length, 1);
  assert.match(posts[0].body, /approve foundation r1/);
  console.log('Controller adapter passed repository binding, review publication and stale sync checks.');
} finally {
  mock.restoreAll();
  await controller?.close();
  fixture.close();
  rmSync(directory, { recursive: true, force: true });
}
