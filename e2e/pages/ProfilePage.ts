/**
 * 「我的」分頁（APP_SPEC §4.9）：本機資料的清除快取、清除收藏（按列展開確認區，再按確認才清除）。
 */
import { expect, type Locator, type Page } from '@playwright/test';

export class ProfilePage {
  readonly page: Page;
  readonly title: Locator;
  /** 「清除快取」那一列（名稱＝標題＋說明；確認按鈕的名稱只有「清除快取」四個字，用 .+ 區分） */
  readonly clearCacheRow: Locator;
  readonly clearFavoritesRow: Locator;
  readonly cancelButton: Locator;

  constructor(page: Page) {
    this.page = page;
    this.title = page.getByRole('heading', { name: '我的', exact: true });
    this.clearCacheRow = page.getByRole('button', { name: /^清除快取.+/ });
    this.clearFavoritesRow = page.getByRole('button', { name: /^清除收藏/ });
    this.cancelButton = page.getByRole('button', { name: '取消', exact: true });
  }

  async goto() {
    await this.page.goto('/profile');
    await expect(this.title).toBeVisible();
  }

  /** 確認區裡的確認按鈕（「清除快取」「清除 3 個收藏」） */
  confirmButton(label: string): Locator {
    return this.page.getByRole('button', { name: label, exact: true });
  }

  /** 確認區的問題（「確定要清除快取嗎？」） */
  confirmQuestion(text: string): Locator {
    return this.page.getByText(text, { exact: true });
  }
}
