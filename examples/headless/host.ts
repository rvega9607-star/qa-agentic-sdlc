import { createPublicKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LocalApprovalBroker, type BrokerManifest } from '../../src/broker.ts';
import { EvidenceJournal } from '../../src/evidence.ts';
import type { HeadlessDeployment } from '../../src/headless-cli.ts';
import { digest, type ChangeEnvelope } from '../../src/policy.ts';

// Synthetic, single-operator foundation phase. Only this fixed demo file can be read.
export function openHeadlessHost(): HeadlessDeployment {
  const dir = process.env.QA_HEADLESS_DEMO_DIR!;
  const config = JSON.parse(readFileSync(join(dir, 'public.json'), 'utf8'));
  const storyPath = join(dir, 'story.json');
  const owner = createPublicKey(config.owner);
  const action = {
    id: 'read-story',
    kind: 'ordinary' as const,
    tool: 'story.read',
    destination: 'demo/DRAFT-17',
    argsJson: '{}',
  };
  const manifest: BrokerManifest = {
    stream: 'demo/DRAFT-17',
    actions: [action],
    maxEffects: 1,
    cleanupUntil: config.expiresAt,
  };
  let criterionCount: number | undefined;
  const broker = new LocalApprovalBroker(join(dir, 'approvals.sqlite'), {
    ownerId: 'demo-owner',
    ownerKey: owner,
    permits: (_, a) => a.tool === action.tool && a.destination === action.destination,
    adapters: new Map([
      [
        action.tool,
        {
          async apply() {
            const bytes = readFileSync(storyPath);
            if (digest(bytes) !== config.storyHash) throw new Error('Demo story changed');
            const story = JSON.parse(bytes.toString('utf8'));
            criterionCount = story.criteria.length;
          },
          async lookup() {
            return 'unknown' as const;
          },
        },
      ],
    ]),
  });
  const evidence = new EvidenceJournal(dir, {
    owner,
    local: createPublicKey(config.local),
    ci: createPublicKey(config.ci),
    maxAgeMs: 60_000,
  });
  const unused = async (): Promise<never> => {
    throw new Error('Outside the demo foundation phase');
  };
  const candidate = { project: 'demo', storyRevision: 'example-v1', sha: 'a'.repeat(40) };
  return {
    options: {
      broker,
      evidence,
      ownerKey: owner,
      profiles: { orchestrator: { model: 'astra', reasoning: 'high' }, maximal: { model: 'astra', reasoning: 'max' } },
      resolvers: {
        async draft(id) {
          if (id !== 'DRAFT-17') throw new Error('Unknown demo draft');
          const envelope: ChangeEnvelope = {
            project: candidate.project,
            storyRevision: candidate.storyRevision,
            candidateSha: candidate.sha,
            phase: 'foundation',
            ownerId: 'demo-owner',
            previousReceipt: 'GENESIS',
            nonce: config.nonce,
            artifactSha256: config.storyHash,
            scopeSha256: '',
            expiresAt: config.expiresAt,
          };
          return { envelope, manifest };
        },
        candidate: async () => candidate,
        grant: async () => ({
          identity: 'demo-orchestrator',
          model: 'astra',
          reasoning: 'high',
          actionIds: [action.id],
        }),
        filteredResult: async () => criterionCount,
        caseArtifact: unused,
        caseArtifactByHash: unused,
        reviewArtifact: unused,
        manual: unused,
        manualReference: unused,
        fixtureAbsent: unused,
        finalCandidate: unused,
        mergedCandidate: unused,
        diagnosis: unused,
        catalog: unused,
        runIdentity: unused,
        signedCompletion: unused,
      },
      async worker(_task, invoke) {
        const count = await invoke(action.id);
        return { outcome: typeof count === 'number' && count > 0 ? 'accepted' : 'needs-clarification' };
      },
      withTargetLock: async (_envelope, work) => work(),
    },
    close() {
      broker.close();
      evidence.close();
    },
  };
}
