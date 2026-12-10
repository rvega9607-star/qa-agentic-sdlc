import { createServer, type IncomingMessage } from 'node:http';
import { once } from 'node:events';
import { cases, type CaseId } from './catalog.ts';

type OwnedDraft = { owner: string; caseId: CaseId; title: string };
type Allocation = { created: number; removed: number };
const identifier = /^[a-f0-9-]{36}$/;
const template = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Draft editor</title>
<main><a href="/drafts">All drafts</a><h1>Draft editor</h1><form><label>Title <input id="title" required></label>
<button type="submit">Save</button></form><p role="status"></p><p role="alert"></p></main>
<script type="module" src="/client.js"></script></html>`;
const client = `const path = '/api' + location.pathname;
const title = document.querySelector('#title');
const status = document.querySelector('[role=status]');
const alert = document.querySelector('[role=alert]');
const response = await fetch(path);
if (response.ok) title.value = (await response.json()).title;
document.querySelector('form').addEventListener('submit', async event => {
  event.preventDefault();
  const result = await fetch(path, {method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:title.value})});
  const data = await result.json();
  alert.textContent = result.ok ? '' : data.message;
  status.textContent = result.ok ? data.message : '';
});`;
const listTemplate = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Drafts</title>
<main><h1>Drafts</h1><ul id="drafts"></ul></main><script type="module" src="/list.js"></script></html>`;
const listClient = `const response = await fetch('/api/drafts');
for (const draft of await response.json()) {
  const item = document.createElement('li');
  const link = document.createElement('a');
  link.href = '/drafts/' + draft.id;
  link.textContent = draft.title;
  item.append(link);
  document.querySelector('#drafts').append(item);
}`;

async function readTitle(request: IncomingMessage): Promise<string> {
  let body = '';
  for await (const part of request) {
    body += part;
    if (body.length > 4096) throw new Error('Payload too large');
  }
  const parsed: unknown = JSON.parse(body);
  if (!parsed || typeof parsed !== 'object' || !('title' in parsed) || typeof parsed.title !== 'string') {
    throw new Error('Expected a title');
  }
  return parsed.title.trim();
}

export async function startApp(fault = false, loseSave = false) {
  const drafts = new Map<string, OwnedDraft>();
  const allocations = new Map<CaseId, Allocation>();
  const server = createServer(async (request, response) => {
    function reply(status: number, data: string, type = 'application/json') {
      response.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'self'; base-uri 'none'; frame-ancestors 'none'" });
      response.end(data);
    }
    const url = request.url ?? '';
    const host = server.address();
    if (!host || typeof host === 'string' || request.headers.host !== '127.0.0.1:' + host.port) {
      return reply(403, '{}');
    }
    if (request.method === 'GET' && url === '/client.js') return reply(200, client, 'text/javascript');
    if (request.method === 'GET' && url === '/list.js') return reply(200, listClient, 'text/javascript');
    if (request.method === 'GET' && url === '/drafts') return reply(200, listTemplate, 'text/html');
    if (request.method === 'GET' && /^\/drafts\/[a-f0-9-]{36}$/.test(url)) return reply(200, template, 'text/html');
    const match = /^\/api\/drafts\/([a-f0-9-]{36})$/.exec(url);
    const owner = request.headers['x-pilot-owner'];
    if (typeof owner !== 'string' || !identifier.test(owner)) return reply(404, '{}');
    if (request.method === 'GET' && url === '/api/drafts') {
      const visible = Array.from(drafts.entries()).filter(([, draft]) => draft.owner === owner)
        .map(([id, draft]) => ({ id, title: draft.title }));
      return reply(200, JSON.stringify(visible));
    }
    if (!match) return reply(404, '{}');
    const id = match[1]!;
    const existing = drafts.get(id);
    try {
      if (request.method === 'PUT') {
        const caseId = request.headers['x-pilot-case'] as CaseId;
        if (!cases.includes(caseId) || existing) return reply(409, '{}');
        const title = await readTitle(request);
        if (!title || drafts.has(id)) return reply(409, '{}');
        const stats = allocations.get(caseId) ?? { created: 0, removed: 0 };
        stats.created++;
        allocations.set(caseId, stats);
        drafts.set(id, { owner, caseId, title });
        return reply(201, '{}');
      }
      if (!existing || existing.owner !== owner) return reply(404, '{}');
      if (request.method === 'GET') return reply(200, JSON.stringify({ title: existing.title }));
      if (request.method === 'DELETE') {
        drafts.delete(id);
        allocations.get(existing.caseId)!.removed++;
        return reply(204, '');
      }
      if (request.method === 'PATCH') {
        const title = await readTitle(request);
        if (!title) return reply(422, JSON.stringify({ message: 'Enter a title' }));
        if (!loseSave) existing.title = title;
        return reply(200, JSON.stringify({ message: fault ? 'Queued' : 'Saved' }));
      }
      return reply(405, '{}');
    } catch {
      return reply(400, '{}');
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const bound = server.address();
  if (!bound || typeof bound === 'string') throw new Error('Loopback listener unavailable');
  return {
    origin: 'http://127.0.0.1:' + bound.port,
    cleanupFor(id: CaseId) {
      const receipt = allocations.get(id);
      return !!receipt && receipt.created === 1 && receipt.removed === 1;
    },
    remaining: () => drafts.size,
    async close() {
      const closed = once(server, 'close');
      server.close();
      server.closeAllConnections();
      await closed;
      drafts.clear();
    },
  };
}
