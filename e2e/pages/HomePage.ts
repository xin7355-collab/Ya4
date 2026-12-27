/**
 * 首頁（地圖分頁）：全台縣市 SVG 地圖（縣市彙總標記）、搜尋入口、營業時段篩選、地圖／清單切換、
 * 底部摘要卡、縣市清單、分頁列。
 */
import { expect, type Locator, type Page } from '@playwright/test';

import { stillBox, untilStill } from '../support/layout';

export class HomePage {
  readonly page: Page;
  readonly title: Locator;
  readonly searchEntry: Locator;
  /** 搜尋列下面左邊那顆：打開找攤位 */
  readonly findShortcut: Locator;
  /** 右邊那顆：「招商中 6 處，最快 12/10 截止」；還不知道幾處時「只看招商中，現在可以報名」 */
  readonly recruitingShortcut: Locator;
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
    this.findShortcut = page.getByRole('button', { name: '找這週可以擺的地方', exact: true });
    this.recruitingShortcut = page.getByRole('button', { name: /^(招商中 \d+\+? 處|只看招商中)，(最快|現在可以報名)/ });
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

  /** 清單模式的縣市篩選 chip（名稱「縣市，不限」「縣市，臺中市，已選取」） */
  get countyChip(): Locator {
    return this.page.getByRole('button', { name: /^縣市，/ });
  }

  /** 「縣市」選單的選項（名稱「臺中市，13 個場地」「臺北市，資料建置中」，比對開頭） */
  countyRadio(countyName: string): Locator {
    return this.page.getByRole('radio', { name: new RegExp(`^${countyName}(，|$)`) });
  }

  /** 清單模式：選一個縣市（選單自動關閉） */
  async chooseCounty(countyName: string) {
    await this.countyChip.tap();
    await this.countyRadio(countyName).tap();
    await expect(this.countyRadio(countyName)).toBeHidden();
    await expect(this.countyChip).toHaveAccessibleName(`縣市，${countyName}，已選取`);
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
   */
  async cardHeadingRestingBox(): Promise<{ x: number; y: number; width: number; height: number }> {
    return stillBox(this.cardHeading(), '摘要卡一直在動，停不下來');
  }

  /**
   * 等縣市標記都停好（件數讀不到、沒有標記也算）；要找「沒被標記蓋住的地方」之前先呼叫這個。
   * 標記等件數回來才畫，先放大再縮回原本大小：還沒畫、或剛畫出來還很小的時候找好的點，按下去時標記已經蓋上來，
   * 點到的是標記（2026-12-26 整套跑時失敗過一次：開了摘要卡、沒有進縣市頁；本機找好點等 0.3 秒再按，每次都點到標記）。
   */
  async waitForRestingMarkers() {
    await expect(this.modeCaption).not.toHaveText('地圖標記載入中…');
    await untilStill(
      () =>
        this.mapMarkers.evaluateAll((els) =>
          els.flatMap((el) => {
            const r = el.getBoundingClientRect();
            return [r.x, r.y, r.width, r.height];
          }),
        ),
      '縣市標記一直在動，停不下來',
    );
  }

  async goto() {
    await this.page.goto('/');
    await expect(this.title).toBeVisible();
  }

  /**
   * 在地圖上點縣市的形狀（例：「臺中市」）→ 直接進縣市頁。有標記的縣市名稱寫在泡泡裡，點泡泡是開摘要卡，
   * 所以像真人一樣找一個沒被標記、別的縣市名稱蓋住的地方點：上下左右 8px 都還是這個縣市的點；
   * 沒有那麼大的空位就用最寬的那一點（320 寬、標記停好以後，臺中市最寬的地方只有 9px），連 5px 都沒有才算點不到。
   */
  async tapCountyShape(name: string) {
    await this.waitForRestingMarkers();
    const point = await this.page.getByTestId('taiwan-map').evaluate((root, name) => {
      const shape = root.querySelector(`path[aria-label="${name}"]`);
      if (!shape) return null;
      shape.scrollIntoView({ block: 'center', inline: 'center' });
      const r = shape.getBoundingClientRect();
      const onShape = (x: number, y: number) => document.elementFromPoint(x, y) === shape;
      let best: { x: number; y: number; room: number } | null = null;
      for (let y = r.top; y <= r.bottom; y += 2) {
        for (let x = r.left; x <= r.right; x += 2) {
          let room = -1; // −1＝這一點本身就不在這個縣市上
          while (room < 8 && [-room - 1, room + 1].every((d) => onShape(x + d, y) && onShape(x, y + d))) room += 1;
          if (room > (best?.room ?? 4)) best = { x, y, room };
          if (room === 8) return best;
        }
      }
      return best;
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
    // 名稱有光暈與本體兩層（同樣的字），取上面那層
    const text = this.taiwanMap.getByText(label, { exact: true }).last();
    await text.scrollIntoViewIfNeeded();
    const box = await text.boundingBox();
    if (!box) throw new Error(`地圖上找不到「${label}」標籤`);
    await this.page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  }
}
