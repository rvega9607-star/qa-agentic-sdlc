import type { SourceRef } from './ports.ts';

export interface ProductBug {
  source: SourceRef;
  caseId: string;
  criterion: string;
  title: string;
  description: string;
  environment: string;
  build: string;
  preconditions: string;
  steps: string[];
  expected: string;
  actual: string;
  runId: string;
  evidence: { kind: 'screenshot' | 'video'; privateId: string; caption: string }[];
}

/** Produce a private tracker draft after the diagnostician confirms a product discrepancy. */
export function renderBug(bug: ProductBug) {
  const valid = (s: unknown) => typeof s === 'string' && !!s.trim();
  const ref = bug.source;
  if (
    !ref ||
    ![
      ref.provider,
      ref.project,
      ref.key,
      ref.revision,
      bug.caseId,
      bug.criterion,
      bug.title,
      bug.description,
      bug.environment,
      bug.build,
      bug.preconditions,
      bug.expected,
      bug.actual,
      bug.runId,
    ].every(valid)
  )
    throw new Error('Missing bug details, source, criterion or run');
  if (/[\r\n]/.test(bug.title) || bug.expected.trim() === bug.actual.trim())
    throw new Error('Use a single-line title and distinguish expected and observed behavior');
  if (!Array.isArray(bug.steps) || !bug.steps.length || !bug.steps.every(valid))
    throw new Error('Ordered reproduction steps required');
  if (
    !Array.isArray(bug.evidence) ||
    !bug.evidence.length ||
    bug.evidence.some(
      (e) =>
        !e ||
        !['screenshot', 'video'].includes(e.kind) ||
        typeof e.privateId !== 'string' ||
        !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(e.privateId) ||
        !valid(e.caption),
    )
  )
    throw new Error('A private screenshot or video reference and caption are required');
  return (
    [
      '# ' + bug.title,
      '## Description',
      bug.description,
      '## Traceability',
      [ref.provider, ref.project, ref.key, ref.revision].join(' / '),
      'Criterion ' + bug.criterion + ' · Case ' + bug.caseId + ' · Run ' + bug.runId,
      '## Environment and build',
      bug.environment + ' · ' + bug.build,
      '## Preconditions',
      bug.preconditions,
      '## Steps to reproduce',
      bug.steps.map((s, i) => i + 1 + '. ' + s).join('\n'),
      '## Expected',
      bug.expected,
      '## Actual',
      bug.actual,
      '## Evidence',
      bug.evidence.map((e) => '- ' + e.kind + ' (' + e.privateId + ') — ' + e.caption).join('\n'),
    ].join('\n\n') + '\n'
  );
}
