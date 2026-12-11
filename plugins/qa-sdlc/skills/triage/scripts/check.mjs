// Reconcile one lane of normalized, sanitized reports. Never imply release eligibility.
import { readFileSync } from 'node:fs';
import { reconcileResults } from './health.ts';

function validId(id) {
  return typeof id === 'string' && id.trim() !== '' && id === id.trim();
}

function validAttempt(row) {
  return (
    row &&
    validId(row.id) &&
    Number.isSafeInteger(row.attempt) &&
    row.attempt >= 0 &&
    ['passed', 'failed', 'skipped', 'interrupted'].includes(row.status)
  );
}

try {
  const { expected, playwright, allure } = JSON.parse(readFileSync(0, 'utf8'));
  if (
    !Array.isArray(expected) ||
    !expected.every(validId) ||
    ![playwright, allure].every((rows) => Array.isArray(rows) && rows.every(validAttempt))
  ) {
    throw new Error();
  }
  const result = reconcileResults(expected, playwright, allure);
  const { healthy, ...metrics } = result;
  // The first recorded row may itself be a retry. Avoid publishing ambiguous totals.
  if (
    metrics.issues.some(
      (issue) =>
        issue === 'invalid-selection' ||
        issue === 'playwright:duplicate' ||
        issue.startsWith('invalid-attempt-sequence:'),
    )
  ) {
    metrics.firstPass = metrics.firstPassRate = metrics.recovered = null;
  }
  console.log(JSON.stringify({ comparison: healthy ? 'consistent-first-pass' : 'investigate', ...metrics }, null, 2));
  if (!healthy) process.exitCode = 1;
} catch {
  console.error(
    JSON.stringify({
      comparison: 'invalid',
      problem: 'Supply expected IDs and normalized Playwright and Allure attempts',
    }),
  );
  process.exitCode = 2;
}
