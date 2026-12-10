export type Outcome = 'passed' | 'failed' | 'skipped' | 'interrupted';
export interface Attempt { id: string; attempt: number; status: Outcome }

// Adapters normalize Allure/Playwright into one ID per case + project + attempt.
// The manifest defines expected IDs before discovery. A missing row is a failure.
export function reconcileResults(expected: string[], playwright: Attempt[], allure: Attempt[]) {
  const issues: string[] = [];
  const ids = new Set(expected);
  if (!ids.size || ids.size !== expected.length) issues.push('invalid-selection');
  function index(name: string, rows: Attempt[]) {
    const result = new Map<string, Attempt>();
    for (const r of rows) {
      if (!ids.has(r.id) || !Number.isInteger(r.attempt) || r.attempt < 0) issues.push(name + ':unexpected');
      const key = JSON.stringify([r.id, r.attempt]);
      if (result.has(key)) issues.push(name + ':duplicate');
      result.set(key, r);
    }
    return result;
  }
  const pw = index('playwright', playwright);
  const ar = index('allure', allure);
  for (const key of new Set([...pw.keys(), ...ar.keys()])) {
    if (!pw.has(key) || !ar.has(key) || pw.get(key)?.status !== ar.get(key)?.status) issues.push('report-mismatch');
  }
  let firstPass = 0;
  let recovered = 0;
  for (const id of ids) {
    const history = playwright.filter(r => r.id === id).sort((a, b) => a.attempt - b.attempt);
    if (history.length === 0) { issues.push('missing:' + id); continue; }
    if (history.some((r, i) => r.attempt !== i)) issues.push('invalid-attempt-sequence:' + id);
    if (history[0]?.status === 'passed') firstPass++;
    if (history[0]?.status === 'failed' && history.at(-1)?.status === 'passed') recovered++;
    if (history.length !== 1 || history[0]?.status !== 'passed') issues.push('not-clean:' + id);
  }
  return { expected: ids.size, firstPass, recovered,
    firstPassRate: ids.size ? firstPass / ids.size : null, issues, healthy: issues.length === 0 };
}
