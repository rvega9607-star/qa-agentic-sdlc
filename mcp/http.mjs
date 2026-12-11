import express from 'express';
import rateLimit from 'express-rate-limit';
import { createRemoteJWKSet, customFetch, jwtVerify } from 'jose';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';

function https(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.href.includes('?') || url.href.includes('#'))
    throw new Error('Provide an HTTPS endpoint without credentials, query or fragment');
  return url;
}

// Terminate TLS at a trusted reverse proxy that preserves the public Host.
// The optional fetch dependency lets tests serve a local JWKS without a network call.
export function createHttpApp(
  { resource, issuer, jwksUri, origins = [], requestsPerMinute = 600 },
  createServer,
  jwksFetch,
) {
  if (!Number.isSafeInteger(requestsPerMinute) || requestsPerMinute < 1)
    throw new Error('Expected a positive HTTP request limit');
  const endpoint = https(resource);
  if (resource !== endpoint.origin + '/mcp' || typeof issuer !== 'string' || !Array.isArray(origins))
    throw new Error('Invalid MCP resource, issuer or origins');
  https(issuer);
  const allowed = new Set(
    origins.map((value) => {
      if (https(value).origin !== value) throw new Error('Expected an exact HTTPS origin');
      return value;
    }),
  );
  const keys = createRemoteJWKSet(https(jwksUri), { [customFetch]: jwksFetch });
  const discovery = '/.well-known/oauth-protected-resource';
  const challenge = 'Bearer resource_metadata="' + endpoint.origin + discovery + '/mcp", scope="qa:read"';
  const app = express();
  app.disable('x-powered-by');
  app.enable('strict routing');
  app.enable('case sensitive routing');
  app.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (
      req.headers.host !== endpoint.host ||
      req.headersDistinct.host?.length !== 1 ||
      (req.headers.origin !== undefined && !allowed.has(req.headers.origin))
    )
      return res.status(403).end();
    if (req.originalUrl.includes('?')) return res.status(400).end();
    next();
  });
  app.get([discovery + '/mcp', discovery], (_req, res) =>
    res.json({
      resource,
      authorization_servers: [issuer],
      scopes_supported: ['qa:read', 'qa:execute'],
      bearer_methods_supported: ['header'],
    }),
  );
  // Bound verification work across this loopback listener. The edge proxy
  // enforces per-client quotas. Never key on an unverified forwarding header.
  const limiter = rateLimit({
    windowMs: 60_000,
    limit: requestsPerMinute,
    keyGenerator: () => 'mcp',
    standardHeaders: 'draft-7',
    legacyHeaders: false,
  });
  app.use('/mcp', limiter);
  app.all('/mcp', async (req, res, next) => {
    const token = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? '')?.[1];
    if (!token || req.headersDistinct.authorization?.length !== 1)
      return res.set('WWW-Authenticate', challenge).status(401).end();
    let claims;
    try {
      const { payload } = await jwtVerify(token, keys, {
        algorithms: ['RS256'],
        typ: 'at+jwt',
        issuer,
        audience: resource,
        requiredClaims: ['exp', 'sub'],
      });
      if (
        payload.aud !== resource ||
        typeof payload.sub !== 'string' ||
        !payload.sub.trim() ||
        !Number.isFinite(payload.exp)
      )
        throw new Error();
      claims = payload;
    } catch {
      return res
        .set('WWW-Authenticate', challenge + ', error="invalid_token"')
        .status(401)
        .end();
    }
    const scopes = typeof claims.scope === 'string' ? claims.scope.split(' ') : [];
    if (!scopes.includes('qa:read'))
      return res
        .set('WWW-Authenticate', challenge + ', error="insufficient_scope"')
        .status(403)
        .end();
    if (req.method !== 'POST') return res.set('Allow', 'POST').status(405).end();
    res.locals.caller = { subject: claims.sub, execute: scopes.includes('qa:execute') };
    next();
  });
  app.post('/mcp', express.json({ limit: '1mb', inflate: false }), async (req, res) => {
    if (!req.is('application/json')) return res.status(415).end();
    if (!req.body || Array.isArray(req.body)) return res.status(400).end();
    // Send only protocol headers to tools. Never forward bearer tokens or cookies.
    const headers = new Headers();
    for (const name of ['accept', 'content-type', 'mcp-protocol-version']) {
      if (req.headers[name]) headers.set(name, req.headers[name]);
    }
    const request = new Request(resource, { method: 'POST', headers });
    const server = createServer(res.locals.caller);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    try {
      await server.connect(transport);
      const reply = await transport.handleRequest(request, { parsedBody: req.body });
      res
        .status(reply.status)
        .set(Object.fromEntries(reply.headers))
        .end(await reply.text());
    } finally {
      await server.close();
    }
  });
  app.use((error, _req, res, _next) => {
    res.status([400, 413, 415].includes(error.status) ? error.status : 500).end();
  });
  return app;
}
