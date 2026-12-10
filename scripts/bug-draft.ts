import { readFile } from 'node:fs/promises';
import { renderBug } from '../src/bug-report.ts';

const [path] = process.argv.slice(2);
if (!path) throw new Error('Supply the path of a private bug JSON file');
process.stdout.write(renderBug(JSON.parse(await readFile(path, 'utf8'))));
