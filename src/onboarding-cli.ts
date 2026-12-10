import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { assessOnboarding, onboardingGoals, teamSizes, type OnboardingGoal, type TeamSize } from './onboarding.ts';

const usage = `Usage: node src/onboarding-cli.ts [--config project.json] [--team solo|small|medium|corporate]
                                   [--goal offline|pilot|governance] [--policy team-policy.json] [--json]
Defaults to the repository's synthetic project example, solo and offline. All stages are reported.
Exit 0: selected stage and prerequisites pass configuration checks; 2: action needed; 1: invalid input.`;

async function readJson(path: string | URL) {
  if (typeof path === 'string' && (/^(?:[a-z]+:\/\/|[\\/]{2})/i.test(path) || !path.trim()))
    throw new Error('Invalid local path');
  const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 1024 * 1024) throw new Error('Expected local configuration file');
    // Keep reads bounded even if another process replaces or extends the file during onboarding.
    const limit = 1024 * 1024;
    const buffer = Buffer.alloc(limit + 1);
    let length = 0;
    while (length <= limit) {
      const chunk = await handle.read(buffer, length, buffer.length - length, null);
      if (!chunk.bytesRead) break;
      length += chunk.bytesRead;
    }
    if (length > limit) throw new Error('Configuration exceeds size limit');
    return JSON.parse(buffer.toString('utf8', 0, length).replace(/^\uFEFF/, '')) as unknown;
  } finally {
    await handle.close();
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      config: { type: 'string' },
      policy: { type: 'string' },
      team: { type: 'string', default: 'solo' },
      goal: { type: 'string', default: 'offline' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log(usage);
    return 0;
  }
  if (!teamSizes.includes(values.team as TeamSize) || !onboardingGoals.includes(values.goal as OnboardingGoal)) {
    throw new Error('Unknown profile');
  }
  const project = await readJson(values.config ?? new URL('../config/project.example.json', import.meta.url));
  const policy = values.policy === undefined ? undefined : await readJson(values.policy);
  const report = assessOnboarding(project, {
    team: values.team as TeamSize,
    goal: values.goal as OnboardingGoal,
    policy,
  });
  if (values.json) console.log(JSON.stringify(report, null, 2));
  else {
    console.log('QA onboarding | ' + report.team + ' | ' + report.goal + ' | ' + report.status);
    for (const stage of onboardingGoals) {
      console.log('\n' + stage.toUpperCase());
      for (const c of report.checks.filter((c) => c.stage === stage)) {
        console.log('  ' + c.status + '  ' + c.id + (c.status === 'missing' ? ' — ' + c.instruction : ''));
      }
    }
    console.log('\nOperator verification');
    for (const action of report.manualVerification) console.log('  ' + action);
  }
  return report.missingForGoal ? 2 : 0;
}

try {
  process.exitCode = await main();
} catch {
  console.error(
    'Unable to assess onboarding. Check the arguments and local JSON files (project schemaVersion 1, maximum 1 MiB per file). Use --help for the supported options.',
  );
  process.exitCode = 1;
}
