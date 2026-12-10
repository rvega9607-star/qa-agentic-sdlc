import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const managed = ['agent-authored', 'agent-assisted'] as const;

export function contributionChanges(body: string | null, current: readonly string[]) {
  // Parse the template's two checkboxes as a unit. Earlier PRs can keep their manually applied labels.
  const section =
    /^## Agent contribution[ \t]*\n\s*?- \[([ xX])\] `agent-authored`[ \t]*\n- \[([ xX])\] `agent-assisted`[ \t]*$/m;
  let fence = '';
  const prose = (body ?? '').split(/\r?\n/).map((line) => {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (!fence && marker) {
      fence = marker[1]!;
    } else if (fence && marker?.[1]?.startsWith(fence) && !marker[2]?.trim()) {
      fence = '';
    } else if (!fence) {
      return line;
    }
    return '>';
  });
  const declared = section.exec(prose.join('\n'));
  if (!declared) return { add: [], remove: [] };
  const desired = managed.filter((_, i) => declared[i + 1]?.toLowerCase() === 'x');
  return {
    add: desired.filter((label) => !current.includes(label)),
    remove: managed.filter((label) => !desired.includes(label) && current.includes(label)),
  };
}

async function sync() {
  const { GITHUB_API_URL, GITHUB_REPOSITORY, GH_TOKEN, PR_NUMBER } = process.env;
  if (!GITHUB_API_URL || !GITHUB_REPOSITORY || !GH_TOKEN || !PR_NUMBER || !/^[1-9]\d*$/.test(PR_NUMBER))
    throw new Error('Missing GitHub Actions context');
  const root = GITHUB_API_URL + '/repos/' + GITHUB_REPOSITORY;
  async function request(path: string, method = 'GET', payload?: unknown) {
    const response = await fetch(root + path, {
      method,
      headers: {
        Authorization: 'Bearer ' + GH_TOKEN,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
      },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    });
    if (!response.ok && !(method === 'DELETE' && response.status === 404))
      throw new Error('GitHub label synchronization failed (' + response.status + ')');
    return response;
  }
  // Read current state on every run so a queued edit cannot replay an older declaration.
  const pr = (await (await request('/pulls/' + PR_NUMBER)).json()) as {
    body: string | null;
    labels: { name: string }[];
  };
  const { add, remove } = contributionChanges(
    pr.body,
    pr.labels.map((l) => l.name),
  );
  const path = '/issues/' + PR_NUMBER + '/labels';
  if (add.length) await request(path, 'POST', { labels: add });
  for (const name of remove) await request(path + '/' + name, 'DELETE');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await sync();
