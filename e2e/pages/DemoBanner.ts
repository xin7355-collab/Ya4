/**
 * 示意資料橫幅（APP_SPEC §3.4）：示意資料模式時每一頁最上方常駐「目前顯示示意資料，並非真實場地資訊」。
 * E2E 一律用示意資料打包（沒有 Supabase 設定）；看不到這條代表打包設定錯了。
 *
 * 和網路橫幅一樣，網頁版沒在看的分頁還留在畫面裡（inert）、下層的堆疊頁被藏起來，每一頁各有一條：
 * 只找「看得到、不在 inert 裡」的那一條。
 */
import type { Locator, Page } from '@playwright/test';

export const DEMO_MODE_BANNER_TEXT = '目前顯示示意資料，並非真實場地資訊';

export class DemoBanner {
  readonly page: Page;
  readonly root: Locator;

  constructor(page: Page) {
    this.page = page;
    this.root = page.locator('[data-testid="demo-mode-banner"]:not([inert] *)').filter({ visible: true });
  }
}
