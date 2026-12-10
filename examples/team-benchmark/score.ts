import { readFile } from 'node:fs/promises';
import { scoreTeamBenchmark } from './benchmark.ts';

try {
  const args = process.argv.slice(2);
  if (args.length !== 1 || (args[0]!.startsWith('-') && args[0] !== '--demo')) {
    throw new Error('Usage: node examples/team-benchmark/score.ts --demo | PRIVATE-PILOT.json');
  }
  const path = args[0] === '--demo' ? new URL('./pilot-template.json', import.meta.url) : args[0]!;
  const data = JSON.parse(await readFile(path, 'utf8'));
  console.log(JSON.stringify(scoreTeamBenchmark(data), null, 2));
} catch (error) {
  console.error(
    error instanceof SyntaxError ? 'Invalid pilot JSON' : error instanceof Error ? error.message : 'Benchmark failed',
  );
  process.exitCode = 1;
}
