/**
 * 縣市頁：有資料的縣市有鄉鎮市區清單＋時段分類磚＋地圖上的場地標記；沒資料的顯示「資料建置中」（ADR-0019）。
 */
import { expect, type Locator, type Page } from '@playwright/test';

import { escapeRegExp } from '../support/text';

/**
 * 鄉鎮市區清單列的無障礙名稱：「東區，2 個場地」「南區，尚無收錄場地」「南區，沒有「夜市」的資料」（篩選分類時）、
 * 「三地門鄉，資料建置中」。時段分類磚（「早市，3 個場地」「夜市，3 個場地」）格式相同，要排除。
 */
const DISTRICT_ROW = /^(?!(早市|夜市|黃昏市場|其他)，)\S+[區鄉鎮市]，(\d+ 個場地|尚無收錄場地|資料建置中|沒有「[^」]+」的資料)$/;

/** 0 筆的區收合成的一列：「其他 16 區尚無資料」「29 區都尚無資料」「其他 26 區沒有「夜市」的資料」 */
const EMPTY_DISTRICTS_TOGGLE = /^(其他 \d+ 區|\d+ 區都)(尚無資料|沒有「[^」]+」的資料)$/;

export type TileLabel = '早市' | '黃昏市場' | '夜市' | '其他';

/** 清單列的名稱拆成區名與後半段（「東區，2 個場地」→ { name: '東區', detail: '2 個場地', count: 2 }） */
export interface DistrictRowEntry {
  name: string;
  detail: string;
  /** 後半段是「N 個場地」時的 N，否則 null */
  count: number | null;
}

export class CountyPage {
  readonly page: Page;
  readonly districtRows: Locator;
  /** 有資料的縣市：0 筆的區收合成的那一列（按了在下方展開；aria-expanded 表示目前狀態） */
  readonly emptyDistrictsToggle: Locator;
  /** 沒資料的縣市：「列出 N 個鄉鎮市區」 */
  readonly listDistrictsButton: Locator;
  /** 地圖上的標記（單一場地＋群聚；只在地圖元件內找） */
  readonly mapMarkers: Locator;
  /** 群聚標記：「這一帶有 N 個場地：…」 */
  readonly clusterMarkers: Locator;
  readonly bottomCard: Locator;
  readonly resetZoomButton: Locator;

  constructor(page: Page) {
    this.page = page;
    this.districtRows = page.getByRole('button', { name: DISTRICT_ROW });
    this.emptyDistrictsToggle = page.getByRole('button', { name: EMPTY_DISTRICTS_TOGGLE });
    this.listDistrictsButton = page.getByRole('button', { name: /^列出 \d+ 個鄉鎮市區$/ });
    this.mapMarkers = page.getByTestId('county-map').getByRole('button');
    this.clusterMarkers = page.getByTestId('county-map').getByRole('button', { name: /^這一帶有 \d+ 個場地：/ });
    this.bottomCard = page.getByTestId('map-bottom-card');
    this.resetZoomButton = page.getByRole('button', { name: '看全縣市地圖', exact: true });
  }

  /** 單一場地標記：VoiceOver 名稱「{場地名}，{區}，{時段}」 */
  venueMarker(venueName: string): Locator {
    return this.page.getByTestId('county-map').getByRole('button', { name: new RegExp(`^${escapeRegExp(venueName)}，`) });
  }

  /**
   * 像真人一樣找到某個場地的標記並點開摘要卡：
   * 看得到單一標記就點；否則點含有它的群聚（地圖放大）；放到最大仍分不開時，摘要卡會列出清單，從清單選。
   * 回傳走過的步驟（例：['zoom', 'zoom', 'marker']），讓測試確認群聚與放大確實發生過。
   */
  async openVenueMarker(venueName: string): Promise<string[]> {
    const steps: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      const single = this.venueMarker(venueName);
      if ((await single.count()) > 0) {
        await single.tap();
        steps.push('marker');
        return steps;
      }
      const listRow = this.bottomCard.getByRole('button', { name: new RegExp(`^${escapeRegExp(venueName)}，`) });
      if ((await listRow.count()) > 0) {
        await listRow.tap();
        steps.push('list');
        return steps;
      }
      // 群聚的名稱最多唸前 5 個場地（clusterAccessibilityLabel）；測試用的示意場地都在前 5 個
      const cluster = this.page
        .getByTestId('county-map')
        .getByRole('button', { name: new RegExp(`^這一帶有 \\d+ 個場地：.*${escapeRegExp(venueName)}`) });
      await expect(cluster, `找不到含「${venueName}」的標記或群聚`).toHaveCount(1);
      const before = await this.mapMarkers.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')).join('\n'));
      await cluster.tap();
      steps.push('cluster');
      // 放大後標記會重新排列；放到最大時則是摘要卡出現
      await expect
        .poll(async () =>
          (await this.bottomCard.count()) > 0
            ? 'card'
            : await this.mapMarkers.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')).join('\n')),
        )
        .not.toBe(before);
    }
    throw new Error(`點了 6 次仍打不開「${venueName}」`);
  }

  async goto(code: string) {
    await this.page.goto(`/county/${code}`);
  }

  /** 畫面內的縣市標題（導覽列標題也是 heading，所以取副標題「…個鄉鎮市區」所在的那一個） */
  heading(name: string): Locator {
    return this.page.getByRole('heading', { name, exact: true }).last();
  }

  /** 標題下方的摘要：「中部・29 個鄉鎮市區」；沒資料的縣市後面加「・資料建置中」 */
  summary(): Locator {
    return this.page.getByText(/^\S+・\d+ 個鄉鎮市區(・資料建置中)?$/);
  }

  async expectLoaded(name: string) {
    await expect(this.heading(name)).toBeVisible();
    await expect(this.summary()).toBeVisible();
  }

  async districtCountFromSummary(): Promise<number> {
    const text = (await this.summary().textContent()) ?? '';
    const m = text.match(/(\d+) 個鄉鎮市區/);
    if (!m) throw new Error(`縣市摘要格式不符：${text}`);
    return Number(m[1]);
  }

  districtRow(name: string): Locator {
    return this.page.getByRole('button', { name: new RegExp(`^${name}，`) });
  }

  /** 目前看得到的鄉鎮市區列（畫面順序） */
  async districtRowEntries(): Promise<DistrictRowEntry[]> {
    const labels = await this.districtRows.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''));
    return labels.map((label) => {
      const [name = '', detail = ''] = label.split('，');
      const m = detail.match(/^(\d+) 個場地$/);
      return { name, detail, count: m ? Number(m[1]) : null };
    });
  }

  /**
   * 縣市頁的時段分類磚（「夜市，3 個場地」；選取後加「，已篩選」）。
   * 地圖上方的分類 chip 也叫「夜市」但沒有件數，這裡只選得到磚。
   */
  sessionTile(label: TileLabel): Locator {
    return this.page.getByRole('button', { name: new RegExp(`^${label}，\\d+ 個場地(，已篩選)?$`) });
  }

  /** 分類磚上的數字 */
  async sessionTileCount(label: TileLabel): Promise<number> {
    const name = (await this.sessionTile(label).getAttribute('aria-label')) ?? '';
    const m = name.match(/，(\d+) 個場地/);
    if (!m) throw new Error(`分類磚名稱格式不符：${name}`);
    return Number(m[1]);
  }

  /** 點地圖上的區塊：點區名標籤的位置（標籤不攔截觸控，點到的是底下的區塊）。標籤有描邊與本體兩層，取上層 */
  async tapMapDistrict(name: string) {
    const label = this.page.getByTestId('county-map').getByText(name, { exact: true }).last();
    await label.scrollIntoViewIfNeeded();
    const box = await label.boundingBox();
    if (!box) throw new Error(`縣市地圖上找不到「${name}」標籤`);
    await this.page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  }

  async openDistrict(name: string) {
    await this.districtRow(name).tap();
  }
}
