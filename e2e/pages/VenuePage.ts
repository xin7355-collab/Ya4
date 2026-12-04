/**
 * 場地頁：營業時段、攤位費模組（含每營業日估算與免責聲明）、招商、底部行動列（導航｜電話｜報名／官網／社群｜收藏）。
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
  /** 營業中／非營業時間徽章（標題列與營業時段列）；暫停營業、已歇業的場地一個都不能有 */
  readonly openStatusBadges: Locator;
  /** 招商的「前往報名頁面」 */
  readonly applyButton: Locator;
  /** 管理或主辦單位的「打電話 04-…」（「地點與聯絡」卡片；沒有電話或電話看不懂的場地不顯示） */
  readonly callButton: Locator;
  /** 底部固定行動列的按鈕列（toolbar「常用操作」）；收藏按鈕只在這裡 */
  readonly actionBar: Locator;
  /** 頁面最下面的「回報錯誤」 */
  readonly reportButton: Locator;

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
    this.openStatusBadges = page.getByText(/^(營業中|非營業時間)$/);
    this.applyButton = page.getByRole('button', { name: '前往報名頁面' });
    this.callButton = page.getByRole('button', { name: /^打電話 / });
    this.actionBar = page.getByRole('toolbar', { name: '常用操作' });
    this.reportButton = page.getByRole('button', { name: '回報錯誤', exact: true });
  }

  /** 行動列裡的按鈕（只找行動列，不會找到頁面裡同名的按鈕） */
  barButton(name: string | RegExp): Locator {
    return this.actionBar.getByRole('button', { name, exact: typeof name === 'string' ? true : undefined });
  }

  /** 行動列按鈕的無障礙名稱，依畫面順序 */
  async barButtonNames(): Promise<string[]> {
    return this.actionBar
      .getByRole('button')
      .evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? (e.textContent ?? '').trim()));
  }

  /** 暫停營業／已歇業橫幅（整塊是一個無障礙元素，名稱「暫停營業：這個場地…」） */
  closureBanner(label: '暫停營業' | '已歇業'): Locator {
    return this.page.getByLabel(new RegExp(`^${label}：`));
  }

  /** 標題列的營業狀態徽章（無障礙名稱「營業狀態：暫停營業」） */
  availabilityBadge(label: '暫停營業' | '已歇業'): Locator {
    return this.page.getByLabel(`營業狀態：${label}`, { exact: true });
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
