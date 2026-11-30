/**
 * 首頁（地圖分頁）：全台縣市 SVG 地圖、搜尋入口、縣市清單、分頁列。
 */
import { expect, type Locator, type Page } from '@playwright/test';

export class HomePage {
  readonly page: Page;
  readonly title: Locator;
  readonly demoBadge: Locator;
  readonly searchEntry: Locator;
  readonly taiwanMap: Locator;
  readonly tabBar: Locator;

  constructor(page: Page) {
    this.page = page;
    this.title = page.getByRole('heading', { name: '攤販人生', exact: true });
    // E2E 一律用示意資料打包（沒有 Supabase 設定）；看不到這個徽章代表打包設定錯了
    this.demoBadge = page.getByText('示意資料', { exact: true });
    this.searchEntry = page.getByRole('search', { name: '搜尋縣市、鄉鎮市區或市場名稱' });
    this.taiwanMap = page.getByRole('img', { name: /^台灣縣市地圖/ });
    this.tabBar = page.getByRole('tablist').filter({ has: page.getByRole('tab', { name: '收藏' }) });
  }

  async goto() {
    await this.page.goto('/');
    await expect(this.title).toBeVisible();
  }

  /**
   * 在地圖上點縣市標籤（例：「台中」）。
   * 標籤本身 pointer-events: none（點擊要穿透到底下的縣市色塊），
   * 所以像真人一樣點標籤所在的座標，而不是對標籤元素發點擊事件。
   */
  async tapMapLabel(label: string) {
    const text = this.taiwanMap.getByText(label, { exact: true });
    await text.scrollIntoViewIfNeeded();
    const box = await text.boundingBox();
    if (!box) throw new Error(`地圖上找不到「${label}」標籤`);
    await this.page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  }
}
