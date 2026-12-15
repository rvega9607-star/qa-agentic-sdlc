import { test as base, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import { parameter } from 'allure-js-commons';
import { caseFromTitle } from './catalog.ts';
import { withOwnedDraft, type Draft } from '../reference/tests/api/owned-draft.ts';
import { DraftList, DraftPage } from '../reference/tests/pages/draft-page.ts';

type Fixtures = { draft: Draft; editor: DraftPage; list: DraftList };
export const test = base.extend<Fixtures>({
  draft: async ({ request, context, baseURL }, use, info) => {
    if (!baseURL || !/^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL)) throw new Error('A loopback origin is required');
    await parameter('PilotAttempt', String(info.retry));
    await parameter('PilotRun', basename(process.env.PILOT_RUN_DIR!));
    const headers = { 'X-Pilot-Owner': randomUUID(), 'X-Pilot-Case': caseFromTitle(info.title) };
    await context.route('**/*', (route) =>
      new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort(),
    );
    await context.setExtraHTTPHeaders(headers);
    await withOwnedDraft(request, '/api/drafts', headers, use);
  },
  editor: async ({ page, draft }, use) => {
    const editor = new DraftPage(page);
    await editor.open(draft.id);
    await expect(editor.title).toHaveValue(draft.title);
    await use(editor);
  },
  list: async ({ page, draft }, use) => {
    // Depend on the same lease and context, even when the list is requested on its own.
    void draft;
    await use(new DraftList(page));
  },
});
export { expect };
