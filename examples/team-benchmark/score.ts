import { readFile } from 'node:fs/promises';
import { scoreTeamBenchmark } from './benchmark.ts';

try {
  const args = process.argv.slice(2);
  const markdown = args[0] === '--markdown';
  if (markdown) args.shift();
  if (args.length !== 1 || (args[0]!.startsWith('-') && args[0] !== '--demo')) {
    throw new Error('Usage: node examples/team-benchmark/score.ts [--markdown] --demo | PRIVATE-PILOT.json');
  }
  const path = args[0] === '--demo' ? new URL('./pilot-template.json', import.meta.url) : args[0]!;
  const data = JSON.parse(await readFile(path, 'utf8'));
  const score = scoreTeamBenchmark(data);
  if (markdown) {
    console.log('# Paired QA pilot\n');
    console.log(score.source === 'synthetic' ? 'Synthetic demonstration. All values are fictional.\n' : 'Measured pilot.\n');
    console.log('| Cohort | Pairs | Arm | Defective stories accepted | Correct stories blocked | Review minutes/story | Decision |');
    console.log('| --- | ---: | --- | ---: | ---: | ---: | --- |');
    for (const cohort of score.bySegment) {
      for (const arm of ['baseline', 'candidate'] as const) {
        const m = cohort[arm];
        const minutes = m.reviewMinutesPerStory?.toFixed(1) ?? 'unavailable';
        console.log(`| ${cohort.segment} | ${cohort.matchedPairs} | ${arm} | ${m.falseApprovals}/${m.knownBad} | ${m.falseBlocks}/${m.knownGood} | ${minutes} | ${cohort.decision} |`);
      }
    }
  } else console.log(JSON.stringify(score, null, 2));
} catch (error) {
  console.error(
    error instanceof SyntaxError ? 'Invalid pilot JSON' : error instanceof Error ? error.message : 'Benchmark failed',
  );
  process.exitCode = 1;
}
