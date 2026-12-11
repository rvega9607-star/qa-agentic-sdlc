// Input is one sanitized JSON draft on stdin. No credentials, paths or provider access.
import { readFileSync } from 'node:fs';
import { assessCase, validatePlan } from './policy.ts';

function check(input) {
  // Accept the public examples/story.json or a StoryPlan with string criterion IDs.
  const criteria = input.criteria.map((entry) => (typeof entry === 'string' ? entry : entry.id));
  const scores = [];
  const cases = input.cases.map((item) => {
    const dimensions = ['oracle', 'repeatability', 'frequency', 'impact', 'effort'];
    if (!dimensions.every((field) => typeof item.design?.[field] === 'string'))
      throw new Error('Use one text rating per dimension');
    if (!Array.isArray(item.criteria)) throw new Error('Link each case to an array of criterion IDs');
    const rating = assessCase(item.design);
    scores.push({ id: item.id, ...rating });
    const automationScore = item.automationScore === undefined ? rating.score : item.automationScore;
    return { ...item, automationScore };
  });
  validatePlan({ criteria, requested: input.requested, cases });
  return { status: 'draft', scores };
}

try {
  const result = check(JSON.parse(readFileSync(0, 'utf8')));
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  const problem =
    error instanceof TypeError || error instanceof SyntaxError
      ? 'Expected a JSON case plan with criteria, requested, cases and complete designs'
      : error.message;
  console.error(JSON.stringify({ status: 'invalid', problem }));
  process.exitCode = 2;
}
