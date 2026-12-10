import { readFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { approvalBytes, digest } from './policy.ts';
import { createSupervisedHost, type SupervisedHostOptions } from './supervised-host.ts';

/** Supplied by the operator's trusted deployment module. */
export interface HeadlessDeployment {
  options: SupervisedHostOptions;
  reportError?(operation: string, error: unknown): void | Promise<void>;
  close(): void | Promise<void>;
}

const usage = `Usage: node src/headless-cli.ts prepare <draft-id>
       node src/headless-cli.ts apply <draft-id> [--signature-file <raw-ed25519-file>]
       node src/headless-cli.ts status <receipt>
Set QA_HEADLESS_HOST to the absolute path of the operator's deployment module.
Use npm run --silent headless:demo for a synthetic run without configuration.`;

function output(value: Record<string, unknown>) {
  process.stdout.write(JSON.stringify({ version: 1, ...value }) + '\n');
}

export async function runHeadlessCommand(
  options: SupervisedHostOptions,
  command: 'prepare' | 'apply' | 'status',
  id: string,
  signature?: Buffer,
) {
  if (command === 'status') return { code: 0, packet: { command, receipt: id, ...options.broker.status(id) } };
  const host = createSupervisedHost(options);
  if (command === 'prepare') {
    const { envelope, manifest, teamApproval } = await host.prepare(id);
    const bytes = approvalBytes(envelope);
    const approval = teamApproval
      ? { mode: 'team', ...teamApproval }
      : { mode: 'solo', signingBytes: bytes.toString('base64') };
    return { code: 0, packet: { command, draftId: id, receipt: digest(bytes), envelope, manifest, approval } };
  }
  const { receipt, outcome, next } = await host.apply(id, signature);
  const succeeded = next !== 'blocked' && (outcome === 'accepted' || outcome === 'manual-complete');
  return { code: succeeded ? 0 : 2, packet: { command, draftId: id, receipt, outcome, next } };
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && ['--help', '-h'].includes(args[0]!)) {
    console.log(usage);
    return 0;
  }
  const { positionals, values } = parseArgs({
    args,
    allowPositionals: true,
    options: { 'signature-file': { type: 'string' } },
  });
  const [command, id] = positionals;
  const signatureFile = values['signature-file'];
  if (
    positionals.length !== 2 ||
    !id?.trim() ||
    (command !== 'prepare' && command !== 'apply' && command !== 'status') ||
    (signatureFile !== undefined && (command !== 'apply' || !signatureFile.trim())) ||
    (command === 'status' && !/^[a-f0-9]{64}$/.test(id))
  ) {
    throw new Error('Invalid arguments');
  }
  const path = process.env.QA_HEADLESS_HOST;
  if (!path || !isAbsolute(path)) {
    output({ error: 'host_not_configured', message: 'Set QA_HEADLESS_HOST to an absolute module path.' });
    return 1;
  }
  let stage = 'open_host';
  try {
    const { openHeadlessHost } = await import(pathToFileURL(path).href);
    const deployment: HeadlessDeployment = await openHeadlessHost();
    try {
      stage = command;
      const signature = signatureFile === undefined ? undefined : await readFile(signatureFile);
      if (signature && signature.length !== 64) {
        output({ error: 'invalid_signature_file', message: 'Supply a raw 64-byte Ed25519 signature.' });
        return 1;
      }
      const result = await runHeadlessCommand(deployment.options, command, id, signature);
      output(result.packet);
      return result.code;
    } catch (error) {
      await deployment.reportError?.(command, error);
      throw error;
    } finally {
      try {
        await deployment.close();
      } catch {
        // The broker may already have committed the receipt. Keep the original result on stdout.
        process.stderr.write('Headless host cleanup failed. Check the protected host log.\n');
      }
    }
  } catch {
    // Adapter exceptions can include private provider responses. Diagnostics belong in the protected host log.
    output({ error: stage + '_failed' });
    return 1;
  }
}

if (import.meta.main) {
  try {
    process.exitCode = await main();
  } catch {
    output({ error: 'invalid_arguments', message: 'Run with --help for usage.' });
    process.exitCode = 1;
  }
}
