import { randomUUID } from 'node:crypto';
import { test as base, expect } from '@playwright/test';
import { DraftPage, DraftList } from '../pages/draft-page.ts';
import { withOwnedDraft, type Draft } from '../api/owned-draft.ts';

// The project adapter must enforce tenant and owner scope on every fixture request.
type Fixtures = { draft: Draft; editor: DraftPage; list: DraftList };
export const test = base.extend<Fixtures>({
  editor: async ({ page }, use) => {
    await use(new DraftPage(page));
  },
  list: async ({ page }, use) => {
    await use(new DraftList(page));
  },
  draft: async ({ request }, use) => {
    await withOwnedDraft(request, '/qa-fixtures/drafts', { 'X-QA-Owner': randomUUID() }, use);
  },
});
export { expect };
