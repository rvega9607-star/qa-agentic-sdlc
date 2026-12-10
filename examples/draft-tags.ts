import { readFileSync } from 'node:fs';
import { caseDetails, type CoverageProfile } from '../src/case-tags.ts';
import type { SourceRef } from '../src/ports.ts';

const story = JSON.parse(readFileSync(new URL('./story.json', import.meta.url), 'utf8')) as { ref: SourceRef };
const profiles = {
  'D17-C1': { criticality: 'medium', corePath: false, journey: 'focused', regressionRisk: 'medium', guardsDefect: false },
  'D17-C2': { criticality: 'medium', corePath: true, journey: 'focused', regressionRisk: 'medium', guardsDefect: false },
  'D17-E1': { criticality: 'high', corePath: true, journey: 'end-to-end', regressionRisk: 'high', guardsDefect: true },
} satisfies Record<string, CoverageProfile>;

export function draftDetails(id: keyof typeof profiles) {
  return caseDetails(story.ref, id, profiles[id]);
}
