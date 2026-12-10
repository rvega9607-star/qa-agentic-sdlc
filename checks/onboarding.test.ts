import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { createPublicKey } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assessOnboarding, teamSizes } from '../src/onboarding.ts';
import type { TeamPolicy, TeamRole } from '../src/team-governance.ts';

const example = () => JSON.parse(readFileSync(new URL('../config/project.example.json', import.meta.url), 'utf8'));
const cli = fileURLToPath(new URL('../src/onboarding-cli.ts', import.meta.url));
function configured() {
  const config = example();
  config.projectId = 'test-project';
  config.owner.githubUserId = '42';
  config.owner.githubLogin = 'example-owner';
  config.execution.environments.qa = {
    origins: ['https://qa.example.invalid'],
    tenant: 'synthetic',
    buildIdentity: 'pilot-build',
  };
  config.execution.candidateBranch = 'main';
  config.execution.requiredReleaseSelection = 'story';
  config.mcp.specKit.roots = ['private-spec-root'];
  config.mcp.playwright.server = 'browser-adapter';
  config.mcp.github = { server: 'repository-adapter', repositories: ['example/project'] };
  config.cost.budgetTokensPerStory = 1000;
  return config;
}
// Public RFC 8032 fixture keys. The onboarding CLI only reads public enrollment records.
const keys = [
  'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a',
  '3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c',
  'fc51cd8e6218a1a38da47ed00230f0580816ed13ba3303ac5deb911548908025',
];
function roster(profile: TeamPolicy['profile'], roles: TeamRole[][]): TeamPolicy {
  return {
    version: 1,
    profile,
    tenant: 'synthetic',
    project: 'test-project',
    rosterVersion: 'one',
    humans: roles.map((roles, i) => ({
      id: 'synthetic-human-' + i,
      kind: 'human',
      roles,
      publicKeyPem: createPublicKey({
        key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(keys[i]!, 'hex').toString('base64url') },
        format: 'jwk',
      })
        .export({ format: 'pem', type: 'spki' })
        .toString(),
    })),
  };
}
test('the synthetic example passes offline checks and identifies separate pilot and team prerequisites', () => {
  for (const team of teamSizes) {
    const report = assessOnboarding(example(), { team, goal: 'offline' });
    assert.equal(report.status, 'configuration-checks-pass');
    assert.ok(report.checks.some((c) => c.id === 'qa-target' && c.status === 'missing'));
    assert.ok(
      report.checks.some((c) => c.stage === 'governance' && c.status === (team === 'solo' ? 'configured' : 'missing')),
    );
  }
  const legacy = example();
  legacy.story.maximumFocused = 7;
  assert.equal(assessOnboarding(legacy, { team: 'solo', goal: 'offline', nodeVersion: '23.1.1' }).missingForGoal, 2);
});
test('project-specific QA pilot accepts scoped spec-only and tracker-only sources and rejects ambiguous targets', () => {
  const config = configured();
  assert.equal(assessOnboarding(config, { team: 'solo', goal: 'pilot' }).missingForGoal, 0);
  config.mcp.specKit.roots = [];
  for (const provider of ['ado', 'jira']) {
    config.mcp[provider] = { server: 'synthetic-adapter', projects: ['allowed'] };
    assert.equal(assessOnboarding(config, { team: 'solo', goal: 'pilot' }).missingForGoal, 0);
    config.mcp[provider] = { server: null, projects: [] };
  }
  config.execution.environments.qa.origins = ['https://qa.example.invalid/accounts'];
  config.execution.requiredReleaseSelection = 'unknown';
  assert.deepEqual(
    assessOnboarding(config, { team: 'solo', goal: 'pilot' })
      .checks.filter((c) => c.status === 'missing')
      .map((c) => c.id)
      .sort(),
    ['qa-target', 'release-selection', 'story-source'],
  );
});
test('governance capacity matches runtime slot rules for all profiles and keeps the requester independent', () => {
  const config = configured();
  const rating = (policy: TeamPolicy) => assessOnboarding(config, { team: policy.profile, goal: 'governance', policy });
  const small = roster('small', [['maintainer'], ['maintainer']]);
  assert.equal(rating(small).missingForGoal, 0);
  assert.ok(
    rating(roster('small', [['maintainer']])).checks.some((c) => c.id === 'release-approval' && c.status === 'missing'),
  );
  const medium = roster(
    'medium',
    Array.from({ length: 3 }, () => ['qa-lead', 'maintainer']),
  );
  assert.equal(rating(medium).missingForGoal, 0);
  assert.ok(
    rating({ ...medium, humans: medium.humans.slice(0, 2) }).checks.some(
      (c) => c.id === 'release-approval' && c.status === 'missing',
    ),
  );
  assert.ok(
    rating({ ...medium, profile: 'corporate' }).checks.some(
      (c) => c.id === 'release-approval' && c.status === 'missing',
    ),
  );
  const corporate = roster(
    'corporate',
    Array.from({ length: 3 }, () => ['qa-lead', 'release-manager']),
  );
  assert.equal(rating(corporate).missingForGoal, 0);
  assert.ok(
    rating({ ...corporate, tenant: 'other' }).checks.some((c) => c.id === 'tenant-alignment' && c.status === 'missing'),
  );
  assert.ok(
    rating({ ...corporate, project: 'other' }).checks.some(
      (c) => c.id === 'project-alignment' && c.status === 'missing',
    ),
  );
  const bad = { ...corporate, humans: [corporate.humans[0]!, corporate.humans[0]!] };
  assert.ok(rating(bad).checks.some((c) => c.id === 'protected-team-policy' && c.status === 'missing'));
  assert.ok(assessOnboarding(config, { team: 'solo', goal: 'governance', policy: small }).missingForGoal > 0);
});
test('the CLI stays read-only and redacts paths, identifiers, configuration values and parse errors', (t) => {
  const workspace = mkdtempSync(join(tmpdir(), 'qa-onboarding-'));
  t.after(() => rmSync(workspace, { recursive: true, force: true }));
  const path = join(workspace, 'private-file-name.json');
  const run = (args: string[]) => spawnSync(process.execPath, [cli, ...args], { cwd: workspace, encoding: 'utf8' });
  const data = configured();
  data.owner.githubLogin = 'sensitive-owner-marker';
  data.retiredCredential = 'sensitive-secret-marker';
  writeFileSync(path, JSON.stringify(data));
  const before = readFileSync(path, 'utf8');
  const result = run(['--config', path, '--goal', 'pilot', '--json']);
  assert.equal(result.status, 0);
  assert.equal(JSON.parse(result.stdout).status, 'configuration-checks-pass');
  assert.equal(run(['--team', 'medium', '--goal', 'governance']).status, 2);
  assert.equal(run([]).status, 0);
  assert.equal(readFileSync(path, 'utf8'), before);
  assert.deepEqual(readdirSync(workspace), ['private-file-name.json']);
  assert.doesNotMatch(result.stdout + result.stderr, /sensitive-|private-file-name|example\.invalid|private-spec-root/);
  writeFileSync(path, 'sensitive-secret-marker');
  for (const args of [
    ['--config', path],
    ['--team', 'sensitive-team'],
    ['--unknown-private-flag'],
    ['--policy', 'https://example.invalid/private'],
  ]) {
    const error = run(args);
    assert.equal(error.status, 1);
    assert.doesNotMatch(error.stdout + error.stderr, /sensitive-|private-file-name|unknown-private|example\.invalid/);
  }
});
