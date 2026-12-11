import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, request } from 'node:http';
import test from 'node:test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createHttpApp } from '../http.mjs';

const { publicKey, privateKey } = await generateKeyPair('RS256');
const jwks = { keys: [{ ...(await exportJWK(publicKey)), kid: 'test' }] };
const issuer = 'https://auth.example.org';
const jwksUri = issuer + '/keys';
const origins = ['https://trusted.example.org'];

async function fixture(t, requestsPerMinute) {
  const listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  t.after(() => listener.close());
  const origin = 'http://127.0.0.1:' + listener.address().port;
  const endpoint = origin + '/mcp';
  const resource = endpoint.replace('http:', 'https:');
  const calls = [];
  function server(caller) {
    const mcp = new McpServer({ name: 'test', version: '1.0.0' });
    mcp.registerTool('who', { inputSchema: {} }, async (_, extra) => {
      calls.push(extra.requestInfo.headers);
      return { content: [{ type: 'text', text: JSON.stringify(caller) }] };
    });
    return mcp;
  }
  listener.on(
    'request',
    createHttpApp({ resource, issuer, jwksUri, origins, requestsPerMinute }, server, async (url) => {
      assert.equal(url, jwksUri);
      return Response.json(jwks);
    }),
  );
  function sign(claims = {}, typ = 'at+jwt', key = privateKey) {
    return new SignJWT({
      sub: 'reader',
      iss: issuer,
      aud: resource,
      exp: Math.floor(Date.now() / 1000) + 300,
      scope: 'qa:read',
      ...claims,
    })
      .setProtectedHeader({ typ, alg: 'RS256', kid: 'test' })
      .sign(key);
  }
  return { origin, endpoint, resource, calls, sign };
}

test('JWT authentication protects each SDK call and only forwards the verified identity and permission', async (t) => {
  const { endpoint, calls, sign } = await fixture(t);
  const client = new Client({ name: 'client', version: '1.0.0' });
  t.after(() => client.close());
  let token = await sign();
  const transport = new StreamableHTTPClientTransport(new URL(endpoint), {
    fetch: (url, init) => {
      const headers = new Headers(init.headers);
      headers.set('Authorization', 'Bearer ' + token);
      headers.set('Cookie', 'private=value');
      headers.set('Origin', origins[0]);
      return fetch(url, { ...init, headers });
    },
  });
  await client.connect(transport);
  assert.equal((await client.listTools()).tools[0].name, 'who');
  const who = async () => JSON.parse((await client.callTool({ name: 'who', arguments: {} })).content[0].text);
  assert.deepEqual(await who(), { subject: 'reader', execute: false });
  token = await sign({ sub: 'operator', scope: 'qa:read qa:execute' });
  assert.deepEqual(await who(), { subject: 'operator', execute: true });
  token = await sign({ scope: 'qa:read qa:execute-other' });
  assert.deepEqual(await who(), { subject: 'reader', execute: false });
  assert.equal(calls.length, 3);
  for (const headers of calls) {
    assert.equal(headers.authorization, undefined);
    assert.equal(headers.cookie, undefined);
  }
});

test('advertises protected resource and rejects wrong identity, audience, token type, signature or scope', async (t) => {
  const { origin, endpoint, resource, sign } = await fixture(t);
  const metadata = '/.well-known/oauth-protected-resource/mcp';
  const response = await fetch(endpoint, { method: 'POST' });
  assert.equal(response.status, 401);
  assert.ok(response.headers.get('www-authenticate').includes(new URL(resource).origin + metadata));
  const doc = await (await fetch(origin + metadata)).json();
  assert.equal(doc.resource, resource);
  assert.deepEqual(doc.authorization_servers, [issuer]);
  assert.deepEqual(doc.scopes_supported, ['qa:read', 'qa:execute']);
  const check = async (token) =>
    fetch(endpoint, { method: 'POST', headers: { authorization: 'Bearer ' + (await token) } });
  const wrong = await generateKeyPair('RS256');
  for (const token of [
    sign({ aud: 'https://wrong.test/mcp' }),
    sign({ aud: [resource, 'other'] }),
    sign({ iss: 'https://wrong.test' }),
    sign({ exp: 1 }),
    sign({ exp: undefined }),
    sign({ sub: '' }),
    sign({}, 'JWT'),
    sign({}, 'at+jwt', wrong.privateKey),
  ])
    assert.equal((await check(token)).status, 401);
  const denied = await check(sign({ scope: 'qa:execute' }));
  assert.equal(denied.status, 403);
  assert.match(denied.headers.get('www-authenticate'), /insufficient_scope/);
});

test('blocks untrusted origins, hosts, query parameters, batches and oversized bodies', async (t) => {
  const { endpoint, sign } = await fixture(t);
  const headers = { authorization: 'Bearer ' + (await sign()), 'content-type': 'application/json' };
  assert.equal((await fetch(endpoint + '?access_token=example', { headers })).status, 400);
  assert.equal((await fetch(endpoint, { headers: { ...headers, origin: 'https://wrong.test' } })).status, 403);
  const host = request(endpoint, { headers: { host: 'wrong.test' } });
  host.end();
  const [result] = await once(host, 'response');
  assert.equal(result.statusCode, 403);
  result.resume();
  assert.equal((await fetch(endpoint, { headers })).status, 405);
  const post = async (body) => (await fetch(endpoint, { method: 'POST', headers, body })).status;
  assert.equal(await post('{'), 400);
  assert.equal(await post('[]'), 400);
  assert.equal(await post(JSON.stringify({ value: 'x'.repeat(1024 * 1024) })), 413);
});

test('limits MCP requests before token verification even when forwarding headers change', async (t) => {
  const { origin, endpoint, calls, sign } = await fixture(t, 2);
  const post = (headers) => fetch(endpoint, { method: 'POST', headers });
  assert.equal((await post({})).status, 401);
  assert.equal((await post({ authorization: 'Bearer invalid' })).status, 401);
  const limited = await post({ authorization: 'Bearer ' + (await sign()), 'x-forwarded-for': '192.0.2.1' });
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
  assert.equal(calls.length, 0);
  assert.equal((await fetch(origin + '/.well-known/oauth-protected-resource/mcp')).status, 200);
});

test('operator configuration requires an HTTPS resource, exact trusted origins and a positive limit', () => {
  const config = { issuer, jwksUri, resource: 'https://qa.example.org/mcp', origins };
  for (const change of [
    { resource: 'http://qa.example.org/mcp' },
    { issuer: 'http://example.org' },
    { jwksUri: 'https://user:pw@example.org' },
    { origins: ['*'] },
    { origins: [issuer + '/path'] },
    { requestsPerMinute: 0 },
    { requestsPerMinute: 1.5 },
  ]) {
    assert.throws(() => createHttpApp({ ...config, ...change }, () => {}));
  }
});
