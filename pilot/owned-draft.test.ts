import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { withOwnedDraft } from '../reference/tests/api/owned-draft.ts';
import { startApp } from './app.ts';

test('concurrent drafts stay isolated and both are removed when one test fails', async (t) => {
  const app = await startApp();
  t.after(() => app.close());
  const owner = () => ({ 'X-Pilot-Owner': randomUUID(), 'X-Pilot-Case': 'D17-C1' });
  const first = owner();
  const second = { ...owner(), 'X-Pilot-Case': 'D17-C2' };
  const request: Parameters<typeof withOwnedDraft>[0] = {
    async fetch(path, options) {
      assert.equal(options.maxRedirects, 0);
      const response = await fetch(app.origin + path, {
        method: options.method,
        headers: options.headers,
        body: JSON.stringify(options.data),
        redirect: 'error',
      });
      return { status: () => response.status };
    },
  };
  await withOwnedDraft(request, '/api/drafts', first, async (a) => {
    await assert.rejects(
      withOwnedDraft(request, '/api/drafts', second, async (b) => {
        assert.notEqual(a.id, b.id);
        assert.equal(app.remaining(), 2);
        const path = app.origin + '/api/drafts/' + a.id;
        assert.equal((await fetch(path, { headers: second, method: 'DELETE' })).status, 404);
        throw new Error('synthetic assertion failure');
      }),
      /synthetic assertion failure/,
    );
    assert.equal(app.remaining(), 1);
    assert.ok(app.cleanupFor('D17-C2'));
  });
  assert.ok(app.cleanupFor('D17-C1'));
  assert.equal(app.remaining(), 0);
});

test('ambiguous creation, invisible seed, rejected teardown and retained data all fail closed', async () => {
  for (const [statuses, expected, used] of [
    [[0, 204, 404], /lost response/, false],
    [[201, 404, 204, 404], /GET returned 404/, false],
    [[201, 200, 403, 404], /DELETE returned 403/, true],
    [[201, 200, 204, 200], /GET returned 200/, true],
  ] as const) {
    const pending = [...statuses];
    const paths = new Set<string>();
    const methods: string[] = [];
    let reached = false;
    await assert.rejects(
      withOwnedDraft(
        {
          async fetch(path, options) {
            paths.add(path);
            methods.push(options.method);
            const status = pending.shift();
            if (status === 0) throw new Error('lost response');
            assert.ok(status);
            return { status: () => status };
          },
        },
        '/api/drafts',
        { 'X-Pilot-Owner': randomUUID() },
        async () => {
          reached = true;
        },
      ),
      expected,
    );
    assert.equal(reached, used);
    assert.equal(paths.size, 1);
    assert.equal(pending.length, 0);
    assert.ok(methods.includes('DELETE'));
  }
});

test('keeps the assertion and both teardown errors in order', async () => {
  const statuses = [201, 200, 403, 200];
  await assert.rejects(
    withOwnedDraft(
      {
        async fetch() {
          const code = statuses.shift()!;
          return { status: () => code };
        },
      },
      '/api/drafts',
      { 'X-Pilot-Owner': randomUUID() },
      async () => {
        throw new Error('first failure');
      },
    ),
    (error: unknown) => {
      assert.ok(error instanceof AggregateError);
      assert.deepEqual(
        error.errors.map((e) => e.message),
        ['first failure', 'Owned draft DELETE returned 403', 'Owned draft GET returned 200'],
      );
      return true;
    },
  );
});
