import test from 'node:test';
import assert from 'node:assert/strict';
import { findClones } from './clones.mjs';

test('finds duplicated token sequences across files despite whitespace or comments', () => {
  const duplicates = findClones(
    [
      ['a.ts', 'return await run(thing);'],
      ['b.ts', '// reason\nreturn   await run(thing);'],
    ],
    7,
  );
  assert.equal(duplicates.length, 1);
  assert.deepEqual(
    duplicates[0][1].map(({ file, line }) => [file, line]),
    [
      ['a.ts', 1],
      ['b.ts', 2],
    ],
  );
});

test('distinguishes different operations and ignores self-overlapping windows', () => {
  assert.equal(
    findClones(
      [
        ['a.ts', 'await save(id)'],
        ['b.ts', 'await read(id)'],
      ],
      5,
    ).length,
    0,
  );
  assert.equal(findClones([['a.ts', 'x x x x']], 3).length, 0);
});
