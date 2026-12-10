import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = resolve(import.meta.dirname, '..');
const [check] = process.argv.slice(2);
const examples = {
  types: ["export const count: number = 'one';\n", 'TS2322'],
  lint: ['export function inspect() { debugger; }\n', 'no-debugger'],
  format: ['export  const     count=1;\n', 'Format '],
  duplicates: [
    Array.from({ length: 30 }, (_, i) => 'export const field' + i + ' = ' + i + ';').join('\n') + '\n',
    'Clone at ',
  ],
};
if (!Object.hasOwn(examples, check)) throw new Error('Unknown quality check.');
const [source, diagnostic] = examples[check];
const area = check === 'duplicates' ? 'src' : 'checks';
const dir = await mkdtemp(resolve(root, area, 'qa-gate-probe-'));
try {
  await writeFile(resolve(dir, 'probe.ts'), source, { flag: 'wx' });
  if (check === 'duplicates') await writeFile(resolve(dir, 'copy.ts'), source, { flag: 'wx' });
  const result = spawnSync(process.execPath, ['quality/check.mjs', check], { cwd: root, encoding: 'utf8' });
  if (result.error) throw result.error;
  const output = (result.stdout + result.stderr).replaceAll('\\', '/');
  const probeDir = relative(root, dir).replaceAll('\\', '/');
  if (result.status !== 1 || !output.includes(probeDir) || !output.includes(diagnostic)) {
    throw new Error('Expected ' + check + ' to reject the controlled fixture with ' + diagnostic + '.\n' + output);
  }
  console.log('Verified that ' + check + ' rejected its controlled failing fixture.');
} finally {
  await rm(dir, { recursive: true, force: true });
}
