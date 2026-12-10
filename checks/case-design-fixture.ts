import type { CaseDesign } from '../src/case-assessment.ts';

export const design: CaseDesign = {
  requirement: 'The reviewed save criterion specifies the value shown after reopening.',
  preconditions: 'An editor has one owned draft.',
  data: 'Use a new disposable draft with an initial title.',
  steps: ['Save the changed title.', 'Reopen the draft and inspect its title.'],
  rationale: 'A lost edit makes the primary editor workflow unusable.',
  oracle: 'observable',
  repeatability: 'isolated',
  frequency: 'each-change',
  impact: 'high',
  effort: 'existing-fixture',
  basis: {
    repeatability: 'The fixture allocates and cleans up an owned draft.',
    frequency: 'The editor is exercised on every code change.',
    impact: 'Losing edits affects the primary workflow.',
    effort: 'The existing draft fixture supports reopening.',
  },
};
