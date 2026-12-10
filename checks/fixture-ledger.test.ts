import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FixtureLedger, type FixtureAdapter } from '../src/fixture-ledger.ts';
import { digest } from '../src/policy.ts';

test('recovers an ambiguous creation after restart and verifies only the original case namespace', async (t) => {
  const workspace = await mkdtemp(join(tmpdir(), 'qa-leases-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const keys = [workspace, digest('qa tenant and exact plan'), digest('approved exploration')] as const;
  let ledger = await FixtureLedger.open(...keys);
  const resources = new Map<string, string>();
  const retired: string[] = [];
  const adapter: FixtureAdapter = {
    async createOwned({ namespace, resourceId }) {
      resources.set(resourceId, namespace);
    },
    async retireOwned({ namespace, resourceId }) {
      if (resources.get(resourceId) === namespace) resources.delete(resourceId);
      retired.push(resourceId);
    },
    async isAbsent({ resourceId }) {
      return !resources.has(resourceId);
    },
  };
  const first = ledger.beginCase('C1', true, {
    ...adapter,
    async createOwned(lease) {
      await adapter.createOwned(lease);
      throw new Error('Confirmation was lost');
    },
  });
  await assert.rejects(first.seed(), /lost/);
  const second = ledger.beginCase('E1', true, adapter);
  const secondId = await second.seed();
  ledger.close();
  ledger = await FixtureLedger.open(...keys);
  try {
    await assert.rejects(
      ledger.reconcileCase('C1', {
        ...adapter,
        async isAbsent() {
          return false;
        },
      }),
      /unverified/,
    );
    assert.throws(() => ledger.proof('C1'), /unverified/);
    const proof = await ledger.reconcileCase('C1', adapter);
    assert.deepEqual([proof.allocations, proof.absent], [1, 1]);
    assert.equal(resources.has(secondId), true);
    assert.equal(retired.includes(secondId), false);
    assert.deepEqual(await ledger.reconcileCase('C1', adapter), proof);
    assert.throws(() => ledger.proof('E1'), /unverified/);
    assert.deepEqual((await ledger.reconcileCase('E1', adapter)).absent, 1);
    assert.equal(resources.size, 0);
  } finally {
    ledger.close();
  }
});

test('read-only cases and closed cases cannot acquire new leases', async (t) => {
  const workspace = await mkdtemp(join(tmpdir(), 'qa-leases-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const ledger = await FixtureLedger.open(workspace, digest('namespace'), digest('receipt'));
  try {
    let created = 0;
    const adapter: FixtureAdapter = {
      async createOwned() {
        created++;
      },
      async retireOwned() {},
      async isAbsent() {
        return true;
      },
    };
    const read = ledger.beginCase('read', false, adapter);
    await assert.rejects(read.seed(), /outside scope/);
    assert.equal((await ledger.reconcileCase('read', adapter)).allocations, 0);
    const write = ledger.beginCase('write', true, adapter);
    await write.seed();
    await ledger.reconcileCase('write', adapter);
    await assert.rejects(write.seed(), /closed/);
    assert.equal(created, 1);
  } finally {
    ledger.close();
  }
});
