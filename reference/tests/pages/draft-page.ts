import type { Page } from '@playwright/test';

export class DraftPage {
  readonly page: Page;
  constructor(page: Page) {
    this.page = page;
  }
  get title() { return this.page.getByRole('textbox', { name: 'Título' }); }
  get confirmation() { return this.page.getByRole('status'); }
  get error() { return this.page.getByRole('alert'); }
  async open(id: string) {
    await this.page.goto('/drafts/' + encodeURIComponent(id));
  }
  async save(title: string) {
    await this.title.fill(title);
    await this.page.getByRole('button', { name: 'Guardar' }).click();
  }
}

export class DraftList {
  readonly page: Page;
  constructor(page: Page) {
    this.page = page;
  }
  async open() { await this.page.goto('/drafts'); }
  async select(title: string) { await this.page.getByRole('link', { name: title, exact: true }).click(); }
}
