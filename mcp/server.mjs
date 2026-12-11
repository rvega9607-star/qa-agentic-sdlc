import { isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { registry } from './gates.mjs';
import { makeServer } from './tools.mjs';
import { createHttpApp } from './http.mjs';

// Paths and identities are startup configuration owned by the operator. No
// project checkout, local discovery or inherited QA_CONFIG can grant access.
const [mode = '--stdio', operator, ...extra] = process.argv.slice(2);
if (
  !['--stdio', '--http'].includes(mode) ||
  extra.length ||
  (mode === '--http' && !operator) ||
  (operator !== undefined && !isAbsolute(operator))
) {
  throw new Error('Usage: node mcp/server.mjs [--stdio [absolute-module] | --http absolute-module]');
}
const runtime = operator ? await (await import(pathToFileURL(operator).href)).openRuntime() : {};
if (operator && (!(runtime.bindings instanceof Map) || !(runtime.grants instanceof Map)))
  throw new Error('An operator module must provide bindings and grants maps');
const access = registry(runtime.bindings, runtime.grants);
const createServer = (actor) => makeServer(access(actor));
let listener;
if (mode === '--http') {
  const port = runtime.port ?? 8787;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid listening port');
  listener = createHttpApp(runtime.http, createServer).listen(port, '127.0.0.1');
} else {
  const server = createServer({ subject: 'local', execute: true });
  await server.connect(new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: 1048576 }));
}

let closing = false;
async function close() {
  if (closing) return;
  closing = true;
  if (listener) await new Promise((done) => listener.close(done));
  else process.stdin.pause();
  await runtime.close?.();
}
process.once('SIGINT', close);
process.once('SIGTERM', close);
process.once('beforeExit', close);
