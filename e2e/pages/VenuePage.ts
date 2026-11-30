/**
 * 場地頁：營業時段、攤位費模組（含每營業日估算與免責聲明）、招商、收藏。
 */
import { expect, type Locator, type Page } from '@playwright/test';

/** 攤位費與招商頁固定顯示的免責聲明開頭（CLAUDE.md §8） */
export const FEE_DISCLAIMER = '資訊僅供參考，擺攤前請向主管機關或管理單位確認';

export class VenuePage {
  readonly page: Page;
  readonly feeSection: Locator;
  readonly addFavorite: Locator;
  readonly removeFavorite: Locator;
  /** 收藏讀取失敗時，收藏按鈕下方的說明與「重試」 */
  readonly favoriteLoadFailed: Locator;
  readonly favoriteRetry: Locator;
  /** 寫入失敗的短暫訊息（role="alert"，APP_SPEC §4.7 原文） */
  readonly favoriteSaveFailed: Locator;

  constructor(page: Page) {
    this.page = page;
    // 攤位費卡片＝同時包含「攤位費」標題與估算文字的最內層容器
    this.feeSection = page
      .locator('div')
      .filter({ has: page.getByRole('heading', { name: '攤位費', exact: true }) })
      .filter({ has: page.getByText('每營業日固定成本估算') })
      .last();
    this.addFavorite = page.getByRole('button', { name: '加入收藏' });
    this.removeFavorite = page.getByRole('button', { name: '取消收藏' });
    this.favoriteLoadFailed = page.getByText('收藏暫時無法讀取，請稍後再試。', { exact: true });
    this.favoriteRetry = page.getByRole('button', { name: '重試讀取收藏', exact: true });
    this.favoriteSaveFailed = page.getByRole('alert').filter({ hasText: '收藏沒有存成功，請再試一次' });
  }

  async goto(id: string) {
    await this.page.goto(`/venue/${id}`);
  }

  /** 場地名稱標題（內容區的 h1，含【示意】前綴；導覽列標題不含前綴） */
  heading(name: string): Locator {
    return this.page.getByRole('heading', { name, exact: true });
  }

  async expectFeeModuleWithEstimate() {
    await expect(this.feeSection).toBeVisible();
    await expect(this.feeSection.getByText('每營業日固定成本估算').first()).toBeVisible();
    // 例：「約 NT$192–249／營業日」「約 NT$350／營業日」
    await expect(this.feeSection.getByText(/^約 NT\$[\d,]+(–[\d,]+)?／營業日$/).first()).toBeVisible();
    await expect(this.feeSection.getByText(new RegExp(`^${FEE_DISCLAIMER}`))).toBeVisible();
  }
}
