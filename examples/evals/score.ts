import { readFile } from 'node:fs/promises';
import { scoreEvaluation } from '../../src/learning.ts';
import { demoEvaluation } from './demo.ts';

async function main(args: string[]) {
  if (args.length === 1 && args[0] === '--demo') {
    const { plan, trials } = demoEvaluation();
    return scoreEvaluation(plan, trials);
  }
  if (args.length !== 2) throw new Error('Usage: node examples/evals/score.ts --demo | PLAN.json TRIALS.json');
  const [plan, trials] = await Promise.all(args.map(async path => JSON.parse(await readFile(path, 'utf8'))));
  return scoreEvaluation(plan, trials);
}

try {
  console.log(JSON.stringify(await main(process.argv.slice(2)), null, 2));
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Evaluation failed');
  process.exitCode = 1;
}
