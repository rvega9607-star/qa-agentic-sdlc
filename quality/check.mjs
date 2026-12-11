import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const quality = import.meta.dirname;
const root = resolve(quality, '..');
process.chdir(root);

async function listFiles(dir, suffix) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = dir + '/' + entry.name;
    if (entry.isDirectory() && entry.name !== 'node_modules') files.push(...(await listFiles(path, suffix)));
    else if (entry.isFile() && path.endsWith(suffix)) files.push(path);
  }
  return files.sort();
}

function run(binary, args) {
  const result = spawnSync(process.execPath, [binary, ...args], { cwd: root, stdio: 'inherit' });
  if (result.error) throw result.error;
  return result.status === 0;
}

async function formatting(files, write) {
  const prettier = await import('prettier');
  const options = JSON.parse(await readFile('quality/prettier.json', 'utf8'));
  const legacy = JSON.parse(await readFile('quality/format-baseline.json', 'utf8'));
  let clean = true;
  for (const path of files) {
    const input = await readFile(path, 'utf8');
    const normalized = input.replaceAll('\r\n', '\n');
    const bytes = Buffer.from(normalized);
    const gitHash = createHash('sha1')
      .update('blob ' + bytes.length + '\0')
      .update(bytes)
      .digest('hex');
    if (legacy[path] === gitHash) continue;
    const canonical = await prettier.format(input, { ...options, filepath: path });
    if (canonical === normalized) continue;
    if (write) {
      await writeFile(path, canonical);
      console.log('Formatted ' + path);
    } else {
      console.error('Format ' + path);
      clean = false;
    }
  }
  return clean;
}

async function duplication(src, print) {
  const { findClones } = await import('./clones.mjs');
  const files = await Promise.all(src.map(async (file) => [file, await readFile(file, 'utf8')]));
  const clones = findClones(files);
  const allowed = JSON.parse(await readFile('quality/clone-baseline.json', 'utf8'));
  const current = {};
  let newWindows = 0;
  for (const [hash, matches] of clones) {
    const paths = matches.map((match) => match.file).sort();
    current[hash] = paths;
    const remaining = [...(allowed[hash] ?? [])];
    const isNew = paths.some((path) => {
      const position = remaining.indexOf(path);
      if (position < 0) return true;
      remaining.splice(position, 1);
      return false;
    });
    if (isNew) {
      if (!print && newWindows < 8) console.error('Clone at ' + matches.map((m) => m.file + ':' + m.line).join(', '));
      newWindows++;
    }
  }
  if (print) {
    console.log(JSON.stringify(current, null, 2));
    return true;
  }
  if (newWindows) console.error(newWindows + ' new duplicate token window(s).');
  return newWindows === 0;
}

const [mode, option] = process.argv.slice(2);
const src = await listFiles('src', '.ts');
const files = [
  ...src,
  ...(await listFiles('checks', '.ts')),
  ...(await listFiles('quality', '.mjs')),
  ...(await listFiles('mcp', '.mjs')),
];
let passed;
switch (mode) {
  case 'types':
    passed = run(join(quality, 'node_modules/typescript/bin/tsc'), ['--project', 'quality/tsconfig.json']);
    break;
  case 'lint':
    passed = run(join(quality, 'node_modules/eslint/bin/eslint.js'), [
      '--no-inline-config',
      '--max-warnings=0',
      '--config',
      'quality/eslint.config.mjs',
      ...files,
    ]);
    break;
  case 'format':
  case 'format-write': {
    const configs = (await listFiles('quality', '.json')).filter((path) => !path.endsWith('/package-lock.json'));
    passed = await formatting([...files, ...configs], mode === 'format-write');
    break;
  }
  case 'duplicates':
    passed = await duplication(src, option === '--print-baseline');
    break;
  default:
    throw new Error('Choose types, lint, format, format-write or duplicates.');
}
if (!passed) process.exitCode = 1;
