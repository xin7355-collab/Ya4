/**
 * 收藏分頁：本機保存（網頁版為 localStorage）。
 */
import { expect, type Locator, type Page } from '@playwright/test';

import { escapeRegExp } from '../support/text';

export class FavoritesPage {
  readonly page: Page;
  readonly title: Locator;
  readonly emptyState: Locator;
  /** 讀取失敗（ADR-0009）：不可顯示成「還沒有收藏」 */
  readonly loadError: Locator;
  readonly retryButton: Locator;

  constructor(page: Page) {
    this.page = page;
    this.title = page.getByRole('heading', { name: '收藏', exact: true });
    this.emptyState = page.getByText('還沒有收藏', { exact: true });
    this.loadError = page.getByText('收藏讀取失敗', { exact: true });
    this.retryButton = page.getByRole('button', { name: '重試', exact: true });
  }

  async goto() {
    await this.page.goto('/favorites');
    await expect(this.title).toBeVisible();
  }

  item(name: string): Locator {
    return this.page.getByRole('button', { name: new RegExp(`^${escapeRegExp(name)}`) });
  }

  removeButton(name: string): Locator {
    return this.page.getByRole('button', { name: `移除收藏：${name}`, exact: true });
  }
}
