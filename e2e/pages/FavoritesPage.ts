/**
 * 收藏分頁：本機保存（網頁版為 localStorage）。
 */
import { expect, type Locator, type Page } from '@playwright/test';

import { escapeRegExp } from '../support/text';

export class FavoritesPage {
  readonly page: Page;
  readonly title: Locator;
  /** 頂部說明一行（APP_SPEC §4.7） */
  readonly storageNote: Locator;
  readonly emptyState: Locator;
  /** 空狀態的說明與按鈕（APP_SPEC §4.7、DESIGN §5.9） */
  readonly emptyMessage: Locator;
  readonly emptyAction: Locator;
  /** 最新狀態沒讀到時的「重新讀取」 */
  readonly reloadStatuses: Locator;
  /** 讀取失敗（ADR-0009）：不可顯示成「還沒有收藏」 */
  readonly loadError: Locator;
  readonly retryButton: Locator;

  constructor(page: Page) {
    this.page = page;
    this.title = page.getByRole('heading', { name: '收藏', exact: true });
    this.storageNote = page.getByText('收藏只存在這支手機，刪除 App 會一起刪除。', { exact: true });
    this.emptyState = page.getByText('還沒有收藏', { exact: true });
    this.emptyMessage = page.getByText('在場地頁按收藏，資料只存在這支手機。', { exact: true });
    this.emptyAction = page.getByRole('button', { name: '去找攤位', exact: true });
    this.reloadStatuses = page.getByRole('button', { name: '重新讀取', exact: true });
    this.loadError = page.getByText('收藏讀取失敗', { exact: true });
    this.retryButton = page.getByRole('button', { name: '重試', exact: true });
  }

  async goto() {
    await this.page.goto('/favorites');
    await expect(this.title).toBeVisible();
  }

  /**
   * 收藏清單裡的那一列。其他分頁切走後還掛在背景（加上 inert，使用者點不到、讀螢幕軟體也念不到，
   * 但 Playwright 的 getByRole 照樣找得到），找攤位清單的同名卡片也是這個名字開頭，所以排除 inert 裡面的。
   */
  item(name: string): Locator {
    return this.page
      .getByRole('button', { name: new RegExp(`^${escapeRegExp(name)}`) })
      .and(this.page.locator(':not([inert] *)'));
  }

  removeButton(name: string): Locator {
    return this.page.getByRole('button', { name: `移除收藏：${name}`, exact: true });
  }
}
