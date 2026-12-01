/**
 * 首頁（地圖分頁）：全台縣市 SVG 地圖（縣市彙總標記）、搜尋入口、營業時段篩選、地圖／清單切換、
 * 底部摘要卡、縣市清單、分頁列。
 */
import { expect, type Locator, type Page } from '@playwright/test';

export class HomePage {
  readonly page: Page;
  readonly title: Locator;
  readonly demoBadge: Locator;
  readonly searchEntry: Locator;
  readonly taiwanMap: Locator;
  readonly tabBar: Locator;
  /** 地圖上的縣市彙總標記（只在地圖元件內找：縣市清單的 chip 名稱相同，不能混在一起） */
  readonly mapMarkers: Locator;
  /** 底部摘要卡（縣市摘要、附近的場地） */
  readonly bottomCard: Locator;
  readonly closeCardButton: Locator;
  readonly listModeTab: Locator;
  readonly mapModeTab: Locator;
  /** 切換列左側的說明（標記載入中／有收錄…的縣市／目前沒有收錄…） */
  readonly modeCaption: Locator;

  constructor(page: Page) {
    this.page = page;
    this.title = page.getByRole('heading', { name: '攤販人生', exact: true });
    // E2E 一律用示意資料打包（沒有 Supabase 設定）；看不到這個徽章代表打包設定錯了
    this.demoBadge = page.getByText('示意資料', { exact: true });
    this.searchEntry = page.getByRole('search', { name: '搜尋縣市、鄉鎮市區或市場名稱' });
    this.taiwanMap = page.getByRole('img', { name: /^台灣縣市地圖/ });
    this.tabBar = page.getByRole('tablist').filter({ has: page.getByRole('tab', { name: '收藏' }) });
    this.mapMarkers = page.getByTestId('taiwan-map').getByRole('button');
    this.bottomCard = page.getByTestId('map-bottom-card');
    this.closeCardButton = this.bottomCard.getByRole('button', { name: '關閉資訊卡', exact: true });
    this.listModeTab = page.getByRole('tab', { name: '清單模式', exact: true });
    this.mapModeTab = page.getByRole('tab', { name: '地圖模式', exact: true });
    this.modeCaption = page.getByText(/^(地圖標記|目前沒有收錄|清單：)/);
  }

  /** 營業時段 chip（「全部時段」「早市」「夜市」…） */
  categoryChip(label: string): Locator {
    return this.page.getByRole('button', { name: label, exact: true });
  }

  /** 縣市標記（名稱開頭，例：「臺中市，試點」） */
  marker(countyName: string): Locator {
    return this.page.getByTestId('taiwan-map').getByRole('button', { name: new RegExp(`^${countyName}，`) });
  }

  /** 摘要卡標題（標題＋副標合成一個 heading，開卡時讀屏焦點移到這裡） */
  cardHeading(): Locator {
    return this.bottomCard.getByRole('heading').first();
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
