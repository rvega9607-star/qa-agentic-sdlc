import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const headings = ['Work item', 'Description', 'What', 'Why', 'How', 'Results', 'How we tested'];
const marker = '<!-- qa-agentic:pr-summary:v1 -->';

export function renderSummary(body: string) {
  const content = new Map<string, string[]>();
  let active = '';
  let fence = '';
  for (const line of body
    .replaceAll('\r\n', '\n')
    .replace(/<!--[\s\S]*?(?:-->|$)/g, '')
    .split('\n')) {
    const delimiter = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    const heading = !fence && /^##[ \t]+(.+?)[ \t]*$/.exec(line);
    if (heading) {
      active = heading[1]!;
      if (headings.includes(active)) {
        if (content.has(active)) throw new Error('Duplicate PR section: ' + active);
        content.set(active, []);
      }
      continue;
    }
    content.get(active)?.push(line);
    if (delimiter && !fence) fence = delimiter[1]!;
    else if (fence && delimiter?.[1]?.startsWith(fence) && !delimiter[2]?.trim()) fence = '';
  }
  const sections = headings.map((heading) => {
    const value = content.get(heading)?.join('\n').trim();
    if (!value) throw new Error('Complete the PR section: ' + heading);
    if (heading === 'Work item' && !/(?:^|[\s(])(?:AB#[1-9]\d*|`AB#<ID>`|AB#<ID>)(?=$|[\s,.;)])/m.test(value))
      throw new Error('Supply an Azure Boards AB# reference or the AB#<ID> placeholder');
    return '## ' + heading + '\n\n' + value;
  });
  return [marker, ...sections].join('\n\n') + '\n';
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const path = process.argv[2];
  if (!path) throw new Error('Supply a Markdown draft or --event for the GitHub pull request');
  if (path === '--event') {
    const payload = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH!, 'utf8'));
    renderSummary(payload.pull_request?.body ?? '');
    console.log('PR summary fields verified');
  } else {
    process.stdout.write(renderSummary(readFileSync(path, 'utf8')));
  }
}
