import { spawnSync } from 'node:child_process';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { digest } from '../../src/policy.ts';

// The demo operator keeps the disposable signing key in this process.
// Each CLI invocation gets the public configuration and opens the persistent stores afresh.
export function createDemo(story = readFileSync(new URL('../story.json', import.meta.url))) {
  const dir = mkdtempSync(join(tmpdir(), 'qa-headless-'));
  const owner = generateKeyPairSync('ed25519');
  const publicKey = () => generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' });
  const config = {
    owner: owner.publicKey.export({ type: 'spki', format: 'pem' }),
    local: publicKey(),
    ci: publicKey(),
    storyHash: digest(story),
    nonce: randomUUID(),
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
  };
  writeFileSync(join(dir, 'public.json'), JSON.stringify(config));
  writeFileSync(join(dir, 'story.json'), story);
  const env = {
    ...process.env,
    QA_HEADLESS_DEMO_DIR: dir,
    QA_HEADLESS_HOST: fileURLToPath(new URL('./host.ts', import.meta.url)),
  };
  return {
    run(...args: string[]) {
      const cli = fileURLToPath(new URL('../../src/headless-cli.ts', import.meta.url));
      const result = spawnSync(process.execPath, [cli, ...args], {
        env,
        encoding: 'utf8',
        timeout: 30_000,
        windowsHide: true,
      });
      if (result.error || result.status === null) throw result.error ?? new Error('Demo process interrupted');
      return { code: result.status, json: JSON.parse(result.stdout) };
    },
    signature(signingBytes: string) {
      const path = join(dir, 'owner.sig');
      writeFileSync(path, sign(null, Buffer.from(signingBytes, 'base64'), owner.privateKey));
      return path;
    },
    close() {
      rmSync(dir, { force: true, recursive: true });
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const demo = createDemo();
  try {
    const prepared = demo.run('prepare', 'DRAFT-17');
    if (prepared.code !== 0) throw new Error('Demo preparation failed');
    const sig = demo.signature(prepared.json.approval.signingBytes);
    const applied = demo.run('apply', 'DRAFT-17', '--signature-file', sig);
    if (applied.code !== 0) throw new Error('Demo application failed');
    const status = demo.run('status', prepared.json.receipt);
    if (status.code !== 0 || status.json.outcome !== 'accepted') throw new Error('Demo receipt verification failed');
    console.log(JSON.stringify({ synthetic: true, result: applied.json, status: status.json }));
  } finally {
    demo.close();
  }
}
