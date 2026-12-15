import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { EvidenceJournal, evidenceBytes, infrastructureDispositionBytes, type RunTicket } from '../src/evidence.ts';
import { digest, releaseEligible, type Evidence } from '../src/policy.ts';

const project = 'demo';
const ids = ['D17-C1', 'D17-E1'];
const target = {
  repo: 'example/qa',
  sha: 'a'.repeat(40),
  buildDigest: digest('build'),
  environment: 'qa',
  selectionHash: digest(JSON.stringify(ids)),
  configHash: digest('config'),
  toolchainHash: digest('tools'),
};
const report = Buffer.from('synthetic report bytes');

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'qa-evidence-'));
  const keys = {
    local: generateKeyPairSync('ed25519'),
    ci: generateKeyPairSync('ed25519'),
    owner: generateKeyPairSync('ed25519'),
  };
  const trust = { local: keys.local.publicKey, ci: keys.ci.publicKey, owner: keys.owner.publicKey, maxAgeMs: 3600000 };
  let now = Date.now();
  let journal = new EvidenceJournal(dir, trust, () => now);
  t.after(() => {
    journal.close();
    rmSync(dir, { recursive: true, force: true });
  });
  function start(lane: Evidence['lane'], runId: string, attempt = 1) {
    return journal.registerRun(project, target, ids, lane, runId, attempt);
  }
  function result(ticket: RunTicket, passed = true): Evidence {
    return {
      lane: ticket.lane,
      target: ticket.target,
      complete: true,
      qualityPassed: passed,
      cleanupPassed: true,
      reportPassed: true,
      results: ids.map((id) => ({ id, status: passed ? 'passed' : 'failed', attempts: 1 })),
    };
  }
  function attest(ticket: RunTicket, evidence = result(ticket)) {
    const signature = sign(null, evidenceBytes(ticket, evidence, digest(report)), keys[ticket.lane].privateKey);
    const evidenceDigest = journal.recordRun(ticket, evidence, report, signature);
    return { evidenceDigest, signature };
  }
  return {
    get journal() {
      return journal;
    },
    keys,
    trust,
    start,
    result,
    attest,
    release: () => journal.verifiedReleaseInputs(project, target, ids),
    advance() {
      now += trust.maxAgeMs;
    },
    reopen() {
      journal.close();
      journal = new EvidenceJournal(dir, trust, () => now);
    },
    dir,
  };
}

test('independent signatures and original report bytes establish exact-target eligibility across restarts', (t) => {
  const s = setup(t);
  const local = s.start('local', 'station-1');
  const ci = s.start('ci', 'job-1');
  s.attest(local);
  assert.throws(s.release, /pending/);
  s.attest(ci);
  s.reopen();
  const verified = s.release();
  assert.equal(releaseEligible(verified.target, verified.requiredIds, verified.local, verified.ci), true);
  assert.throws(() => s.journal.verifiedReleaseInputs(project, { ...target, sha: 'b'.repeat(40) }, ids), /Fresh/);
  assert.throws(() => s.journal.verifiedReleaseInputs('other-project', target, ids), /Fresh/);
  assert.throws(() => s.journal.verifiedReleaseInputs(project, target, [ids[0]!]), /selection/);
  s.advance();
  assert.throws(s.release, /Fresh/);
});

test('malformed records, overlapping identities, swapped signatures and altered report bytes are rejected', (t) => {
  const s = setup(t);
  assert.throws(() => new EvidenceJournal(s.dir, { ...s.trust, owner: s.trust.ci }), /independent/);
  const ticket = s.start('ci', 'job-1');
  const evidence = s.result(ticket);
  const signed = evidenceBytes(ticket, evidence, digest(report));
  assert.throws(
    () => s.journal.recordRun(ticket, evidence, report, sign(null, signed, s.keys.local.privateKey)),
    /Untrusted/,
    'run signature must reject a different lane',
  );
  const good = sign(null, signed, s.keys.ci.privateKey);
  assert.throws(() => s.journal.recordRun(ticket, evidence, Buffer.from('edited'), good), /Untrusted/);
  assert.throws(() => s.journal.recordRun({ ...ticket, runId: 'edited' }, evidence, report, good), /Untrusted/);
  assert.throws(
    () => s.journal.recordRun(ticket, { ...evidence, qualityPassed: 'false' } as unknown as Evidence, report, good),
    /Invalid/,
  );
  assert.throws(() => s.journal.recordRun(ticket, { ...evidence, extra: true } as Evidence, report, good), /Invalid/);
  assert.equal(
    releaseEligible(
      target,
      ids,
      { ...evidence, lane: 'local', cleanupPassed: 'true' } as unknown as Evidence,
      evidence,
    ),
    false,
  );
  s.journal.recordRun(ticket, evidence, report, good);
  assert.doesNotThrow(() => s.journal.recordRun(ticket, evidence, report, good));
  assert.throws(() => s.attest(ticket, s.result(ticket, false)), /Conflicting/);
  assert.throws(() => s.start('ci', 'job-1'), /duplicated/);
  assert.throws(() => s.start('ci', 'job-2', 2), /predecessor/);
});

test('a new green run retains the first failure and requires an owner disposition and two subsequent clean lanes', (t) => {
  const s = setup(t);
  s.attest(s.start('local', 'local-first'));
  const failure = s.start('ci', 'job-1');
  const { evidenceDigest } = s.attest(failure, s.result(failure, false));
  s.attest(s.start('ci', 'job-1', 2));
  s.reopen();
  assert.throws(s.release, /Unresolved/);
  const reason = 'Owner verified a runner outage using the synthetic infrastructure log';
  const body = infrastructureDispositionBytes(failure, evidenceDigest, reason);
  assert.throws(
    () => s.journal.acceptInfrastructureDisposition(failure, reason, sign(null, body, s.keys.ci.privateKey)),
    /Owner signature/,
  );
  const approved = sign(null, body, s.keys.owner.privateKey);
  s.journal.acceptInfrastructureDisposition(failure, reason, approved);
  assert.throws(s.release, /Fresh/);
  s.attest(s.start('ci', 'job-fresh'));
  assert.throws(s.release, /Fresh/);
  s.attest(s.start('local', 'local-fresh'));
  s.journal.acceptInfrastructureDisposition(failure, reason, approved);
  assert.equal(s.release().ci.results.length, ids.length);
  assert.equal(s.journal.history(project, target).length, 5);
  assert.equal(s.journal.history(project, target).filter((row) => row.reason === reason).length, 1);
});

test('a pending or cancelled run cannot be omitted from a later clean release', (t) => {
  const s = setup(t);
  const previous = s.start('local', 'interrupted-station');
  s.attest(s.start('local', 'new-station'));
  s.attest(s.start('ci', 'job-1'));
  assert.throws(s.release, /pending/);
  s.attest(previous, { ...s.result(previous), complete: false, results: [] });
  assert.throws(s.release, /Unresolved/);
});

test('a same-SHA merge starts a distinct epoch and requires two signed post-merge lanes', (t) => {
  const s = setup(t);
  s.attest(s.start('local', 'local-pr'));
  s.attest(s.start('ci', 'ci-pr'));
  s.release();
  const receipt = digest('accepted merge of this exact stream');
  const verifyFinal = () => s.journal.verifiedReleaseInputs(project, target, ids, receipt);
  assert.throws(verifyFinal, /epoch/);
  s.journal.anchorMerge('demo/story', project, target.repo, target.sha, receipt);
  assert.throws(verifyFinal, /Fresh/);
  const lane = (name: 'local' | 'ci', id: string) => s.journal.registerRun(project, target, ids, name, id, 1, receipt);
  s.attest(lane('local', 'local-main'));
  s.attest(s.start('ci', 'unrelated-ci'));
  assert.throws(verifyFinal, /Fresh/);
  s.attest(lane('ci', 'ci-main'));
  s.reopen();
  assert.equal(verifyFinal().local.lane, 'local');
  assert.throws(
    () => s.journal.anchorMerge('demo/story', project, target.repo, target.sha, digest('other merge')),
    /Conflicting/,
  );
  const failed = s.start('ci', 'earlier-scope-incident');
  s.attest(failed, s.result(failed, false));
  assert.throws(verifyFinal, /Unresolved/);
});
