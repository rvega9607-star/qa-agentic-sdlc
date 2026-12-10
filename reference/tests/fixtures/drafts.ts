import { randomUUID } from 'node:crypto';
import { test as base, expect } from '@playwright/test';
import { DraftPage, DraftList } from '../pages/draft-page.ts';

// Proposed sandbox API contract: a client-chosen ID and owner token scope PUT/DELETE.
// DELETE returns 204 for deletion or 404 for absence; GET confirms absence.
// The project adapter must demonstrate tenant + owner enforcement before first use.
type Draft = { id: string; title: string };
type Fixtures = { draft: Draft; editor: DraftPage; list: DraftList };
export const test = base.extend<Fixtures>({
  editor: async ({ page }, use) => { await use(new DraftPage(page)); },
  list: async ({ page }, use) => { await use(new DraftList(page)); },
  draft: async ({ request }, use) => {
    const id = randomUUID();
    const title = 'QA-' + id;
    const path = '/qa-fixtures/drafts/' + id;
    const headers = { 'X-QA-Owner': randomUUID() };
    try {
      const created = await request.put(path, { headers, data: { title }, maxRedirects: 0 });
      expect(created.status(), 'seed created').toBe(201);
      await use({ id, title });
    } finally {
      const removed = await request.delete(path, { headers, maxRedirects: 0 });
      expect([204, 404], 'cleanup acknowledged').toContain(removed.status());
      const remaining = await request.get(path, { headers, maxRedirects: 0 });
      expect(remaining.status(), 'owned record removed').toBe(404);
    }
  },
});
export { expect };
