import type { SourceRef } from './ports.ts';

export interface CoverageProfile {
  criticality: 'high' | 'medium' | 'low';
  corePath: boolean;
  journey: 'focused' | 'end-to-end';
  regressionRisk: 'high' | 'medium' | 'low';
  guardsDefect: boolean;
}

export interface ScriptCase {
  caseId: string;
  source: SourceRef;
  profile: CoverageProfile;
}
interface DiscoverySuite {
  suites?: DiscoverySuite[];
  specs?: { tags: string[]; tests: { projectName: string; annotations: { type: string; description?: string }[] }[] }[];
}
/** Verify scoped Playwright --list --reporter=json output against the approved automated case catalog. */
export function verifyScriptTags(catalog: ScriptCase[], report: { suites: DiscoverySuite[]; errors: unknown[] }) {
  if (
    !Array.isArray(catalog) ||
    !catalog.length ||
    !Array.isArray(report.suites) ||
    !Array.isArray(report.errors) ||
    report.errors.length
  )
    throw new Error('A complete discovery report and catalog are required');
  const expected = new Map(
    catalog.map((c) => [encodeURIComponent(c.caseId), caseDetails(c.source, c.caseId, c.profile)]),
  );
  if (expected.size !== catalog.length) throw new Error('Duplicate approved case ID');
  const found = new Set<string>();
  const rows = new Set<string>();
  function visit(suite: DiscoverySuite) {
    for (const spec of suite.specs ?? []) {
      const tags = spec.tags.filter((t) => /^(case:|source:|e2e$|smoke$|regression$)/.test(t));
      const id = tags.find((t) => t.startsWith('case:'))?.slice(5);
      const required = id && expected.get(id);
      if (
        !id ||
        !required ||
        !spec.tests.length ||
        tags.length !== required.tag.length ||
        !required.tag.every((t) => tags.includes(t.slice(1)))
      )
        throw new Error('Discovered tags differ from the approved catalog');
      for (const test of spec.tests) {
        const row = JSON.stringify([id, test.projectName]);
        const source = test.annotations.filter((a) => a.type === 'source');
        if (rows.has(row) || source.length !== 1 || source[0]?.description !== required.annotation.description)
          throw new Error('Duplicate script or incorrect source annotation');
        rows.add(row);
      }
      found.add(id);
    }
    for (const child of suite.suites ?? []) visit(child);
  }
  report.suites.forEach(visit);
  if (found.size !== expected.size) throw new Error('An approved case has no script');
}
export function caseDetails(source: SourceRef, caseId: string, profile: CoverageProfile) {
  if (
    ![source.provider, source.project, source.key, source.revision, caseId].every(
      (s) => typeof s === 'string' && s.trim().length > 0,
    )
  )
    throw new Error('Source identity, revision and case ID required');
  if (
    !['high', 'medium', 'low'].includes(profile.criticality) ||
    !['high', 'medium', 'low'].includes(profile.regressionRisk) ||
    !['focused', 'end-to-end'].includes(profile.journey) ||
    typeof profile.corePath !== 'boolean' ||
    typeof profile.guardsDefect !== 'boolean'
  )
    throw new Error('Incomplete coverage profile');
  const tag = ['@source:' + encodeURIComponent(source.key), '@case:' + encodeURIComponent(caseId)];
  if (profile.journey === 'end-to-end') tag.push('@e2e');
  if (profile.criticality === 'high' && profile.corePath) tag.push('@smoke');
  if (profile.guardsDefect || profile.regressionRisk !== 'low') tag.push('@regression');
  return {
    tag,
    annotation: {
      type: 'source',
      description: JSON.stringify({
        provider: source.provider,
        project: source.project,
        key: source.key,
        revision: source.revision,
      }),
    },
  };
}
