import { readFile } from 'node:fs/promises';
import { verifyScriptTags } from '../src/case-tags.ts';

const [catalogPath, discoveryPath] = process.argv.slice(2);
if (!catalogPath || !discoveryPath) throw new Error('Supply an approved catalog and the scoped Playwright discovery JSON');
const values = await Promise.all([catalogPath, discoveryPath].map(async path => JSON.parse(await readFile(path, 'utf8'))));
verifyScriptTags(values[0], values[1]);
