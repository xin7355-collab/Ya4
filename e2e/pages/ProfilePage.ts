/**
 * 「我的」分頁（APP_SPEC §4.9）：資料模式的最後成功更新時間、本機資料的清除快取、清除收藏（按列展開確認區，再按確認才清除）、
 * 「關於」與隱私權政策、內容政策的入口。
 */
import { expect, type Locator, type Page } from '@playwright/test';

export class ProfilePage {
  readonly page: Page;
  readonly title: Locator;
  /** 「清除快取」那一列（名稱＝標題＋說明；確認按鈕的名稱只有「清除快取」四個字，用 .+ 區分） */
  readonly clearCacheRow: Locator;
  readonly clearFavoritesRow: Locator;
  readonly cancelButton: Locator;
  /** 資料模式卡片裡的「最後成功更新：…」 */
  readonly lastUpdate: Locator;
  /** 「關於」卡片的「資料來源與授權」（打開 /about） */
  readonly aboutRow: Locator;
  /** 「關於」卡片的「隱私權政策」（外部網頁，Linking.openURL） */
  readonly privacyRow: Locator;
  /** 「關於」卡片的「內容政策」（外部網頁，Linking.openURL） */
  readonly contentPolicyRow: Locator;

  constructor(page: Page) {
    this.page = page;
    // 切到別的分頁後「我的」還掛在背景（加上 inert，看不到、讀螢幕軟體也念不到），Playwright 照樣找得到：排除 inert 裡面的，
    // 「我的」真的在前景時才算（見 FavoritesPage.item 的說明）
    const active = page.locator(':not([inert] *)');
    this.title = page.getByRole('heading', { name: '我的', exact: true }).and(active);
    this.clearCacheRow = page.getByRole('button', { name: /^清除快取.+/ });
    this.clearFavoritesRow = page.getByRole('button', { name: /^清除收藏/ });
    this.cancelButton = page.getByRole('button', { name: '取消', exact: true });
    this.lastUpdate = page.getByText(/^最後成功更新：/).and(active);
    this.aboutRow = page.getByRole('button', { name: /^資料來源與授權/ });
    this.privacyRow = page.getByRole('button', { name: /^隱私權政策/ });
    this.contentPolicyRow = page.getByRole('button', { name: /^內容政策/ });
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
