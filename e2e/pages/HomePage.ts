/**
 * 首頁（地圖分頁）：全台縣市 SVG 地圖（縣市彙總標記）、搜尋入口、營業時段篩選、地圖／清單切換、
 * 底部摘要卡、縣市清單、分頁列。
 */
import { expect, type Locator, type Page } from '@playwright/test';

export class HomePage {
  readonly page: Page;
  readonly title: Locator;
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
  /** 切換列左側的說明（標記載入中／有收錄…的縣市／目前沒有…） */
  readonly modeCaption: Locator;

  constructor(page: Page) {
    this.page = page;
    this.title = page.getByRole('heading', { name: '攤販人生', exact: true });
    this.searchEntry = page.getByRole('search', { name: '搜尋縣市、鄉鎮市區或市場名稱' });
    this.taiwanMap = page.getByRole('img', { name: /^台灣縣市地圖/ });
    this.tabBar = page.getByRole('tablist').filter({ has: page.getByRole('tab', { name: '收藏' }) });
    this.mapMarkers = page.getByTestId('taiwan-map').getByRole('button');
    this.bottomCard = page.getByTestId('map-bottom-card');
    this.closeCardButton = this.bottomCard.getByRole('button', { name: '關閉資訊卡', exact: true });
    this.listModeTab = page.getByRole('tab', { name: '清單模式', exact: true });
    this.mapModeTab = page.getByRole('tab', { name: '地圖模式', exact: true });
    this.modeCaption = page.getByText(/^(地圖標記|目前沒有|清單：)/);
  }

  /** 營業時段 chip（「全部時段」「早市」「夜市」…） */
  categoryChip(label: string): Locator {
    return this.page.getByRole('button', { name: label, exact: true });
  }

  /** 縣市標記（名稱開頭，例：「臺中市，13 個場地」） */
  marker(countyName: string): Locator {
    return this.page.getByTestId('taiwan-map').getByRole('button', { name: new RegExp(`^${countyName}，`) });
  }

  /** 摘要卡標題（標題＋副標合成一個 heading，開卡時讀屏焦點移到這裡） */
  cardHeading(): Locator {
    return this.bottomCard.getByRole('heading').first();
  }

  /** 摘要卡標題現在的 y（找不到時 NaN，讓 expect.poll 繼續等） */
  async cardHeadingY(): Promise<number> {
    return (await this.cardHeading().boundingBox())?.y ?? Number.NaN;
  }

  /**
   * 摘要卡停好之後的標題位置；要拿座標去拖曳、比位置之前先呼叫這個。
   * 卡片打開有 240ms 的滑入動畫（往上 48pt），toBeVisible 在動畫一開始就成立：
   * 動畫中量到的標題比停好時低 13～18px，拖曳範圍（抓取條＋標題列）只到標題中心往下約 26px，
   * 機器一忙量得更早，起點就落到下面的內容區，拖了沒反應（2026-12-05 CI 偶發失敗，本機用過期座標重現過）。
   * 連續 3 次（間隔 100ms）量到同一個位置才算停好：動畫只有 240ms，200ms 內幾乎不動就表示已經停了，不用固定等待。
   */
  async cardHeadingRestingBox(): Promise<{ x: number; y: number; width: number; height: number }> {
    const ys: number[] = [];
    let box: { x: number; y: number; width: number; height: number } | null = null;
    await expect
      .poll(
        async () => {
          box = await this.cardHeading().boundingBox();
          ys.push(box?.y ?? Number.NaN);
          const recent = ys.slice(-3);
          return recent.length === 3 && Math.max(...recent) - Math.min(...recent) < 0.5;
        },
        { message: '摘要卡一直在動，停不下來', intervals: [100] },
      )
      .toBe(true);
    if (!box) throw new Error('找不到摘要卡標題');
    return box;
  }

  async goto() {
    await this.page.goto('/');
    await expect(this.title).toBeVisible();
  }

  /**
   * 在地圖上點縣市的形狀（例：「臺中市」）→ 直接進縣市頁。有標記的縣市名稱寫在泡泡裡，點泡泡是開摘要卡，
   * 所以像真人一樣找一個沒被標記、別的縣市名稱蓋住的地方點：周圍 8px 都還是這個縣市的點。
   */
  async tapCountyShape(name: string) {
    const point = await this.page.getByTestId('taiwan-map').evaluate((root, name) => {
      const shape = root.querySelector(`path[aria-label="${name}"]`);
      if (!shape) return null;
      shape.scrollIntoView({ block: 'center', inline: 'center' });
      const r = shape.getBoundingClientRect();
      const onShape = (x: number, y: number) => document.elementFromPoint(x, y) === shape;
      for (let y = r.top + 8; y < r.bottom - 8; y += 4) {
        for (let x = r.left + 8; x < r.right - 8; x += 4) {
          if (onShape(x, y) && onShape(x - 8, y) && onShape(x + 8, y) && onShape(x, y - 8) && onShape(x, y + 8)) return { x, y };
        }
      }
      return null;
    }, name);
    if (!point) throw new Error(`地圖上找不到「${name}」可以點的地方`);
    await this.page.touchscreen.tap(point.x, point.y);
  }

  /**
   * 在地圖上點縣市標籤（例：「台中」；有標記的縣市沒有標籤，見 tapCountyShape）。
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
