import { teamPolicyDigest, teamRequirements, type TeamPolicy } from './team-governance.ts';

export const teamSizes = ['solo', 'small', 'medium', 'corporate'] as const;
export const onboardingGoals = ['offline', 'pilot', 'governance'] as const;
export type TeamSize = (typeof teamSizes)[number];
export type OnboardingGoal = (typeof onboardingGoals)[number];
type Stage = OnboardingGoal;
type RecordValue = Record<string, unknown>;

interface Check {
  id: string;
  stage: Stage;
  status: 'configured' | 'missing';
  instruction: string;
}
const isRecord = (v: unknown): v is RecordValue => typeof v === 'object' && v !== null && !Array.isArray(v);
const record = (v: unknown): RecordValue => (isRecord(v) ? v : {});
const text = (v: unknown): v is string => typeof v === 'string' && !!v.trim();
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.length > 0 && v.every(text);
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;

function isOrigin(value: string) {
  try {
    const url = new URL(value);
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    return (
      (url.protocol === 'https:' || (loopback && url.protocol === 'http:')) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname === '/' &&
      (value === url.origin || value === url.origin + '/')
    );
  } catch {
    return false;
  }
}

function hasDistinctApprovers(
  policy: TeamPolicy,
  phase: 'foundation' | 'review' | 'pull-request' | 'deploy',
  risk: 'routine' | 'elevated' | 'release',
) {
  const rule = teamRequirements(policy.profile, phase, risk);
  const slots = rule.slots.map(
    (slot) =>
      new Set(
        policy.humans
          .filter((person) => slot.roles.some((role) => person.roles.includes(role)))
          .map((person) => person.id),
      ),
  );
  slots.sort((a, b) => a.size - b.size);
  // Humans with identical eligibility affect a quorum identically. Check one representative per pattern.
  const requesters = new Map<string, string>();
  for (const person of policy.humans) {
    const pattern = rule.excludeRequester ? slots.map((slot) => (slot.has(person.id) ? '1' : '0')).join('') : '';
    requesters.set(pattern, person.id);
  }
  return [...requesters.values()].every((requester) => {
    const claimed = new Set<string>();
    function fill(index: number): boolean {
      const slot = slots[index];
      if (!slot) return true;
      for (const id of slot) {
        if (claimed.has(id) || (rule.excludeRequester && id === requester)) continue;
        claimed.add(id);
        const assigned = fill(index + 1);
        claimed.delete(id);
        if (assigned) return true;
      }
      return false;
    }
    return fill(0);
  });
}

/** Inspect already supplied metadata. The doctor cannot enroll humans or grant capabilities. */
export function assessOnboarding(
  project: unknown,
  options: {
    team: TeamSize;
    goal: OnboardingGoal;
    policy?: unknown;
    nodeVersion?: string;
  },
) {
  if (!isRecord(project) || project.schemaVersion !== 1) throw new Error('Unsupported project configuration.');
  const { team, goal } = options;
  if (!teamSizes.includes(team) || !onboardingGoals.includes(goal)) throw new Error('Unknown onboarding profile.');
  const checks: Check[] = [];
  function check(stage: Stage, id: string, configured: boolean, instruction: string) {
    checks.push({ stage, id, status: configured ? 'configured' : 'missing', instruction });
  }

  const nodeVersion = options.nodeVersion ?? process.versions.node;
  const node = /^(\d+)\.(\d+)\.\d+$/.exec(nodeVersion);
  check(
    'offline',
    'node-runtime',
    !!node && node[1] === '24' && Number(node[2]) >= 12,
    'Use Node.js 24.12 or later within 24.x.',
  );
  const story = record(project.story);
  check(
    'offline',
    'story-case-limits',
    positive(story.minimumFocused) &&
      positive(story.maximumFocused) &&
      story.minimumFocused <= story.maximumFocused &&
      story.maximumFocused <= 6 &&
      story.requiredE2E === 1,
    'Choose one to six focused cases and exactly one E2E per story.',
  );

  const owner = record(project.owner);
  check(
    'pilot',
    'human-owner',
    (positive(owner.githubUserId) ||
      (typeof owner.githubUserId === 'string' && /^[1-9]\d*$/.test(owner.githubUserId))) &&
      text(owner.githubLogin),
    'Register a verified human owner ID and login in protected project settings.',
  );
  const profiles = record(project.models);
  const astra = record(profiles.astra),
    maximal = record(profiles.maximal),
    standard = record(profiles.standard);
  const roles = record(project.roles);
  check(
    'pilot',
    'model-routing',
    roles.orchestrator === 'astra' &&
      roles.coder === 'maximal' &&
      roles.reviewer === 'maximal' &&
      text(astra.id) &&
      astra.fallback === false &&
      (astra.reasoning === 'high' || astra.reasoning === 'max') &&
      text(maximal.id) &&
      maximal.reasoning === 'max' &&
      maximal.fallback === false &&
      text(standard.id),
    'Assign the orchestrator to the pinned Astra profile and coding and review to the maximum-reasoning profile.',
  );
  const execution = record(project.execution);
  const qa = record(record(execution.environments).qa);
  check(
    'pilot',
    'qa-target',
    strings(qa.origins) && qa.origins.every(isOrigin) && text(qa.tenant) && text(qa.buildIdentity),
    'Register the QA origin allowlist, tenant and build identity. Use HTTPS or loopback HTTP origins.',
  );
  check(
    'pilot',
    'release-selection',
    text(execution.candidateBranch) &&
      strings(execution.selections) &&
      text(execution.requiredReleaseSelection) &&
      execution.selections.includes(execution.requiredReleaseSelection),
    'Name the candidate branch and select the required release suite from the configured selections.',
  );
  const mcp = record(project.mcp);
  const spec = record(mcp.specKit);
  const sourced = [mcp.jira, mcp.ado].some((value) => {
    const source = record(value);
    return text(source.server) && strings(source.projects);
  });
  check(
    'pilot',
    'story-source',
    (spec.transport === 'local-read' && strings(spec.roots)) || sourced,
    'Configure at least one approved Spec Kit root or a scoped Jira or Azure DevOps source.',
  );
  const browser = record(mcp.playwright);
  check(
    'pilot',
    'browser-scope',
    text(browser.server) && browser.isolatedProfiles === true,
    'Configure the approved browser server and an isolated profile for manual testing.',
  );
  const github = record(mcp.github);
  check(
    'pilot',
    'github-scope',
    text(github.server) && strings(github.repositories),
    'Configure the GitHub adapter and its permitted repositories for the supervised run.',
  );
  const evidence = record(project.evidence);
  check(
    'pilot',
    'evidence-privacy',
    evidence.media === 'local-private' && evidence.ciPublish === 'aggregate-only' && positive(evidence.maxDaysLocal),
    'Keep media private, publish CI aggregates and set a positive local retention window.',
  );
  const budget = record(project.cost);
  check(
    'pilot',
    'agent-budget',
    positive(budget.budgetTokensPerStory) && positive(budget.maxDiagnosticIterationsPerApproval),
    'Set a per-story token budget and a diagnostic iteration limit.',
  );
  check(
    'pilot',
    'qa-only',
    record(project.release).productionEnabled === false,
    'Disable production effects in the QA pilot configuration.',
  );

  if (team === 'solo') {
    check(
      'governance',
      'solo-owner-mode',
      options.policy === undefined,
      'Use the original single-owner receipt protocol. Select a team profile when supplying a roster.',
    );
  } else {
    let policy: TeamPolicy | undefined;
    try {
      const candidate = options.policy as TeamPolicy;
      teamPolicyDigest(candidate);
      if (candidate.profile === team) policy = candidate;
    } catch {
      /* Only emit fixed diagnostic text. Policy fields may contain confidential metadata. */
    }
    check(
      'governance',
      'protected-team-policy',
      !!policy,
      'Supply a valid protected roster for the selected team profile, using distinct human identities and public keys.',
    );
    check(
      'governance',
      'tenant-alignment',
      !!policy && text(qa.tenant) && policy.tenant === qa.tenant,
      'Bind the protected team policy and QA environment to the same tenant.',
    );
    check(
      'governance',
      'project-alignment',
      !!policy && text(project.projectId) && policy.project === project.projectId,
      'Set projectId to the protected project identifier used in approval envelopes and the team policy.',
    );
    const scenarios = [
      ['ordinary-approval', 'foundation', 'routine'],
      ['independent-review', 'review', 'routine'],
      ['change-approval', 'pull-request', 'elevated'],
      ['release-approval', 'deploy', 'release'],
    ] as const;
    for (const [id, phase, risk] of scenarios) {
      const rule = teamRequirements(team, phase, risk);
      const slots = rule.slots.map((slot) => 'one of [' + slot.roles.join(', ') + ']').join(' plus ');
      check(
        'governance',
        id,
        !!policy && hasDistinctApprovers(policy, phase, risk),
        'Provide ' +
          slots +
          ' for ' +
          phase +
          ', with a different human per slot.' +
          (rule.excludeRequester ? ' Exclude the requester.' : ' The requester may fill a slot.'),
      );
    }
  }
  const throughGoal = onboardingGoals.slice(0, onboardingGoals.indexOf(goal) + 1);
  const missing = checks.filter((c) => throughGoal.includes(c.stage) && c.status === 'missing').length;
  const manualVerification = [
    'Confirm live provider identity, effective grants and model availability with the project owner.',
    'Rehearse expiration, cleanup, independent evidence, final-SHA verification and rollback in QA.',
  ];
  if (team !== 'solo')
    manualVerification.push(
      'Verify protected roster custody, tenant binding, revocation and approval receipts for actual requesters.',
    );
  return {
    version: 1 as const,
    team,
    goal,
    status: missing ? ('action-needed' as const) : ('configuration-checks-pass' as const),
    missingForGoal: missing,
    checks,
    manualVerification,
  };
}
