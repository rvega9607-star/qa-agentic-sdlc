import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

const root = resolve(import.meta.dirname, '..');
const probes = [
  [
    'phase-artifacts',
    '!verify(null, bytes, artifact.reviewerKey, artifact.signature)',
    'reviewer signature must block dispatch',
  ],
  [
    'policy',
    '!verify(null, approvalBytes(expected), trustedOwnerKey, signature)',
    'owner signature must reject a different key',
  ],
  [
    'evidence',
    '!verify(null, bytes, this.#trust[ticket.lane], signature)',
    'run signature must reject a different lane',
  ],
] as const;

// One controlled mutation per temporary checkout. Unrelated failures and missing targets fail the probe.
for (const [name, target, diagnostic] of probes) {
  test('detects removal of the signature check in ' + name, async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'qa-signature-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    await cp(join(root, 'src'), join(dir, 'src'), { recursive: true });
    await mkdir(join(dir, 'checks'));
    const suite = 'checks/' + name + '.test.ts';
    for (const file of ['package.json', 'checks/case-design-fixture.ts', suite]) {
      await copyFile(join(root, file), join(dir, file));
    }
    const path = join(dir, 'src', name + '.ts');
    const source = await readFile(path, 'utf8');
    assert.equal(source.split(target).length, 2, 'Expected exactly one mutation target in ' + name);
    function run() {
      const result = spawnSync(process.execPath, ['--test', '--test-reporter=tap', suite], {
        cwd: dir,
        encoding: 'utf8',
        timeout: 30000,
        env: { ...process.env, NODE_TEST_CONTEXT: undefined },
      });
      if (result.error) throw result.error;
      return result;
    }
    const control = run();
    assert.equal(control.status, 0, control.stdout + control.stderr);
    await writeFile(path, source.replace(target, 'false'));
    const mutated = run();
    assert.equal(mutated.status, 1, 'Signature mutation survived in ' + name);
    assert.ok(mutated.stdout.includes(diagnostic), mutated.stdout + mutated.stderr);
  });
}
