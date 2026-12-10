import { test as base, expect, type Locator, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import { parameter } from 'allure-js-commons';
import { caseFromTitle } from '../catalog.ts';

class DraftPage {
  readonly title: Locator;
  readonly feedback: Locator;
  readonly error: Locator;
  private readonly page: Page;

  constructor(page: Page) {
    this.page = page;
    this.title = page.getByRole('textbox', { name: 'Title' });
    this.feedback = page.getByRole('status');
    this.error = page.getByRole('alert');
  }
  async open(id: string) { await this.page.goto('/drafts/' + id); }
  async selectFromList(title: string) {
    await this.page.getByRole('link', { name: 'All drafts', exact: true }).click();
    await this.page.getByRole('link', { name: title, exact: true }).click();
  }
  async save(title: string) {
    await this.title.fill(title);
    await this.page.getByRole('button', { name: 'Save' }).click();
  }
}

type Draft = { id: string; initialTitle: string; editor: DraftPage };
const test = base.extend<{ draft: Draft }>({
  draft: async ({ request, context, page, baseURL }, use, info) => {
    if (!baseURL) throw new Error('A loopback origin is required');
    await parameter('PilotAttempt', String(info.retry));
    await parameter('PilotRun', basename(process.env.PILOT_RUN_DIR!));
    const id = randomUUID();
    const initialTitle = 'Example ' + id;
    const headers = { 'X-Pilot-Owner': randomUUID(), 'X-Pilot-Case': caseFromTitle(info.title) };
    const path = '/api/drafts/' + id;
    await context.route('**/*', route => new URL(route.request().url()).origin === baseURL
      ? route.continue() : route.abort());
    await context.setExtraHTTPHeaders(headers);
    try {
      const seeded = await request.put(path, { headers, data: { title: initialTitle }, maxRedirects: 0 });
      expect(seeded.status()).toBe(201);
      const editor = new DraftPage(page);
      await editor.open(id);
      await expect(editor.title).toHaveValue(initialTitle);
      await use({ id, initialTitle, editor });
    } finally {
      const removed = await request.delete(path, { headers, maxRedirects: 0 });
      expect([204, 404]).toContain(removed.status());
      const absent = await request.get(path, { headers, maxRedirects: 0 });
      expect(absent.status()).toBe(404);
    }
  },
});

test('D17-C1 rejects a whitespace-only title and preserves the saved value', async ({ draft }) => {
  await draft.editor.save('   ');
  await expect(draft.editor.error).toHaveText('Enter a title');
  await draft.editor.open(draft.id);
  await expect(draft.editor.title).toHaveValue(draft.initialTitle);
});

test('D17-C2 confirms a successful save', async ({ draft }) => {
  await draft.editor.save('Reviewed title');
  await expect(draft.editor.feedback).toHaveText('Saved');
});

test('D17-E1 reopens an edited draft and displays its new title', async ({ draft }) => {
  await draft.editor.selectFromList(draft.initialTitle);
  await expect(draft.editor.title).toHaveValue(draft.initialTitle);
  await draft.editor.save('Release candidate');
  await expect(draft.editor.feedback).toHaveText('Saved');
  await draft.editor.selectFromList('Release candidate');
  await expect(draft.editor.title).toHaveValue('Release candidate');
});
