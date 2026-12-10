import { draftDetails } from '../examples/draft-tags.ts';

export const cases = ['D17-C1', 'D17-C2', 'D17-E1'] as const;
export type CaseId = (typeof cases)[number];

export function selectCases(selection: string, explicit = ''): CaseId[] {
  if (selection !== 'case-ids' && explicit) throw new Error('Case IDs require the case-ids selection');
  if (selection === 'story') return [...cases];
  if (['smoke', 'regression', 'e2e'].includes(selection)) return cases.filter(id => draftDetails(id).tag.includes('@' + selection));
  if (selection !== 'case-ids') throw new Error('Unknown selection');
  const ids = explicit.split(',').map(id => id.trim());
  if (new Set(ids).size !== ids.length || ids.some(id => !cases.includes(id as CaseId))) {
    throw new Error('Supply distinct catalog case IDs');
  }
  return cases.filter(id => ids.includes(id));
}

export function caseFromTitle(title: string): CaseId {
  const id = title.split(' ')[0] as CaseId;
  if (!cases.includes(id)) throw new Error('Unrecognized test title in report');
  return id;
}
