import type { Page } from '@playwright/test';

export class DraftPage {
  private readonly page: Page;
  constructor(page: Page) {
    this.page = page;
  }
  get title() {
    return this.page.getByRole('textbox', { name: 'Title' });
  }
  get confirmation() {
    return this.page.getByRole('status');
  }
  get error() {
    return this.page.getByRole('alert');
  }
  async open(id: string) {
    await this.page.goto('/drafts/' + encodeURIComponent(id));
  }
  async save(title: string) {
    await this.title.fill(title);
    await this.page.getByRole('button', { name: 'Save' }).click();
  }
}

export class DraftList {
  private readonly page: Page;
  constructor(page: Page) {
    this.page = page;
  }
  async openFromEditor() {
    await this.page.getByRole('link', { name: 'All drafts', exact: true }).click();
  }
  async open() {
    await this.page.goto('/drafts');
  }
  async select(title: string) {
    await this.page.getByRole('link', { name: title, exact: true }).click();
  }
}
