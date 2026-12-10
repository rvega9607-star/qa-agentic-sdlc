/** Evidence retained with the signed case plan. Recompute the score before authoring. */
export interface CaseDesign {
  requirement: string;
  preconditions: string;
  data: string;
  steps: string[];
  rationale: string;
  oracle: 'observable' | 'human-judgment';
  repeatability: 'isolated' | 'resettable' | 'uncontrolled';
  frequency: 'each-change' | 'release' | 'once';
  impact: 'high' | 'medium' | 'low';
  effort: 'existing-fixture' | 'new-fixture' | 'costly';
  basis: { repeatability: string; frequency: string; impact: string; effort: string };
}
export function assessCase(design: CaseDesign) {
  if (
    !design ||
    ![
      design.requirement,
      design.preconditions,
      design.data,
      design.rationale,
      design.basis?.repeatability,
      design.basis?.frequency,
      design.basis?.impact,
      design.basis?.effort,
    ].every((s) => typeof s === 'string' && s.trim().length > 0) ||
    !Array.isArray(design.steps) ||
    !design.steps.length ||
    !design.steps.every((s) => typeof s === 'string' && s.trim().length > 0)
  )
    throw new Error('Explain the source criterion, setup, steps, expected result and scoring inputs');
  const parts = {
    oracle: { observable: 25, 'human-judgment': 0 }[design.oracle],
    repeatability: { isolated: 25, resettable: 15, uncontrolled: 0 }[design.repeatability],
    frequency: { 'each-change': 20, release: 10, once: 0 }[design.frequency],
    impact: { high: 20, medium: 10, low: 0 }[design.impact],
    effort: { 'existing-fixture': 10, 'new-fixture': 5, costly: 0 }[design.effort],
  };
  if (!Object.values(parts).every(Number.isFinite)) throw new Error('Unrecognized scoring input');
  const raw = Object.values(parts).reduce((sum, points) => sum + points, 0);
  const score = design.oracle === 'human-judgment' || design.repeatability === 'uncontrolled' ? Math.min(raw, 49) : raw;
  const decision = score >= 80 ? 'automate' : score >= 50 ? 'review' : 'manual';
  return { parts, score, decision } as const;
}
