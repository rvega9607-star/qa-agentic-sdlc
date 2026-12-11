import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { LocalApprovalBroker } from '../../src/broker.ts';
import { EvidenceJournal } from '../../src/evidence.ts';
import { approvalBytes, digest } from '../../src/policy.ts';
import { createSupervisedHost } from '../../src/supervised-host.ts';
import { makeServer } from '../tools.mjs';
import { registry, supervised } from '../gates.mjs';

// All signing lives in this synthetic operator fixture. There is no signing MCP method.
async function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'qa-mcp-'));
  const owner = generateKeyPairSync('ed25519');
  const calls = [];
  const state = { loseResponse: false };
  const manifest = {
    stream: 'private/story-17',
    actions: [
      {
        id: 'inspect',
        kind: 'ordinary',
        tool: 'story.read',
        destination: 'private-store',
        argsJson: '{"private":"sensitive"}',
      },
    ],
    maxEffects: 1,
    cleanupUntil: '2099-02-01T00:00:00Z',
  };
  const envelope = {
    project: 'demo',
    storyRevision: '1',
    phase: 'foundation',
    candidateSha: 'a'.repeat(40),
    artifactSha256: digest('artifact'),
    previousReceipt: 'GENESIS',
    ownerId: 'owner',
    expiresAt: '2099-01-01T00:00:00Z',
    nonce: randomUUID(),
  };
  const broker = new LocalApprovalBroker(join(dir, 'approvals.db'), {
    ownerId: 'owner',
    ownerKey: owner.publicKey,
    permits: (_e, a) => a.destination === 'private-store',
    adapters: new Map([
      [
        'story.read',
        {
          async apply(action) {
            calls.push(action.id);
            if (state.loseResponse) throw new Error('sensitive provider detail');
          },
          async lookup() {
            return 'unknown';
          },
        },
      ],
    ]),
  });
  const evidence = new EvidenceJournal(dir, {
    owner: owner.publicKey,
    ci: generateKeyPairSync('ed25519').publicKey,
    local: generateKeyPairSync('ed25519').publicKey,
    maxAgeMs: 60_000,
  });
  const options = {
    broker,
    evidence,
    ownerKey: owner.publicKey,
    profiles: { orchestrator: { model: 'astra', reasoning: 'high' }, maximal: { model: 'astra', reasoning: 'max' } },
    resolvers: {
      async draft() {
        return { envelope, manifest };
      },
      async candidate() {
        return { project: 'demo', storyRevision: '1', sha: envelope.candidateSha };
      },
      async grant() {
        return { identity: 'orchestrator', model: 'astra', reasoning: 'high', actionIds: ['inspect'] };
      },
    },
    async worker(_, invoke) {
      await invoke('inspect');
      return { outcome: 'accepted' };
    },
    withTargetLock: (_, work) => work(),
  };
  async function approve() {
    const draft = await createSupervisedHost(options).prepare('private-draft');
    state.signature = sign(null, approvalBytes(draft.envelope), owner.privateKey);
  }
  const gate = supervised({
    project: 'demo',
    stream: manifest.stream,
    options,
    current: () => 'private-draft',
    withDraftLock: (work) => work(),
    async decision() {
      if (state.swap) {
        envelope.nonce = randomUUID();
        await approve();
      }
      return { ready: !!state.signature, signature: state.signature };
    },
  });
  const access = registry(new Map([['story', gate]]), new Map([['qa', new Map([['story', 'execute']])]]));
  const server = makeServer(access({ subject: 'qa', execute: true }));
  const client = new Client({ name: 'tester', version: '1.0.0' });
  t.after(async () => {
    await client.close();
    await server.close();
    broker.close();
    evidence.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  await client.connect(a);
  const call = (name, args = {}) => client.callTool({ name, arguments: { workflow: 'story', ...args } });
  const preview = (await call('qa_gate_status')).structuredContent;
  return {
    state,
    approve,
    calls,
    call,
    preview,
    apply: (args = {}) => call('qa_apply_gate', { expected: preview.expected, ...args }),
  };
}

test('supervised MCP waits for an external signature and consumes concurrent dispatches at most once', async (t) => {
  const f = await setup(t);
  assert.doesNotMatch(JSON.stringify(f.preview), /sensitive|private|nonce|argsJson|ownerId|signingBytes/);
  assert.equal((await f.apply()).structuredContent.status, 'awaiting-approval');
  assert.equal((await f.apply({ signature: 'forged' })).isError, true);
  assert.equal((await f.apply({ workflow: 'other' })).isError, true);
  assert.deepEqual(f.calls, []);
  await f.approve();
  const results = await Promise.all([f.apply(), f.apply()]);
  assert.equal(results.filter((r) => r.structuredContent?.next === 'intake').length, 1);
  assert.deepEqual(f.calls, ['inspect']);
  const result = await f.call('qa_receipt_status', { receipt: f.preview.receipt });
  assert.deepEqual(result.structuredContent.execution, { state: 'finished', revoked: false, outcome: 'accepted' });
  assert.equal((await f.apply()).structuredContent.status, 'check-receipt');
});

test('a separately signed draft swapped during execution fails the transactional packet check', async (t) => {
  const f = await setup(t);
  await f.approve();
  f.state.swap = true;
  assert.equal((await f.apply()).isError, true);
  assert.equal((await f.apply()).structuredContent.status, 'stale-preview');
  assert.deepEqual(f.calls, []);
});

test('lost provider response preserves reconciliation and cannot replay an effect', async (t) => {
  const f = await setup(t);
  await f.approve();
  f.state.loseResponse = true;
  const result = await f.apply();
  assert.equal(result.isError, true);
  assert.doesNotMatch(JSON.stringify(result), /sensitive/);
  assert.equal((await f.apply()).structuredContent.execution.state, 'reconcile');
  assert.deepEqual(f.calls, ['inspect']);
});
