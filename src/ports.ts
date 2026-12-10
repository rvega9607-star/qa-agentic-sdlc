export interface SourceRef {
  provider: 'speckit' | 'jira' | 'ado' | (string & {});
  project: string;
  key: string;
  revision: string;
}
export interface StorySnapshot {
  ref: SourceRef;
  contentHash: string;
  feature: string;
  actors: string[];
  criteria: { id: string; behavior: string; oracle: string; risk: 'high' | 'medium' | 'low' }[];
  unresolved: string[];
}
export interface StorySource {
  readonly id: string;
  readApproved(ref: SourceRef, receipt: string): Promise<StorySnapshot>;
}
export interface ObservedInteraction {
  routeTemplate: string;
  action: string;
  locator: string;
  visibleBefore: string;
  visibleAfter: string;
  request?: { method: string; pathTemplate: string; status: number };
  state?: { field: string; evidence: 'source' | 'instrumented' | 'inferred'; reference: string };
}
export interface ManualHandoff {
  story: SourceRef;
  appBuild: string;
  caseId: string;
  outcome: 'passed' | 'failed' | 'blocked';
  expected: string;
  actual: string;
  steps: ObservedInteraction[];
  dataRecipe: string;
  cleanup: 'verified' | 'failed' | 'not-needed';
  cleanupEvidence?: { allocations: number; absent: number; proofHash: string };
  privateEvidenceIds: string[];
}
export interface FeatureModule {
  id: string;
  version: string;
  features: string[];
  source: StorySource | null;
  requestedCapabilities: string[];
}
export interface LearningProposal {
  cause: string;
  sampleSize: number;
  anonymizedExample: string;
  baseline: { flakes: number; duplicates: number; tokens: number };
  candidate: { flakes: number; duplicates: number; tokens: number };
  falsePositives: number;
  reproduction: string;
  rollbackRevision: string;
}
