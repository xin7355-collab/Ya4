/**
 * 縣市頁：試點（臺中市）有鄉鎮市區清單＋時段分類磚；非試點顯示「資料建置中」。
 */
import { expect, type Locator, type Page } from '@playwright/test';

/**
 * 鄉鎮市區清單列的無障礙名稱：「東區，2 個場地」「南區，尚無收錄場地」「三地門鄉，資料建置中」。
 * 時段分類磚（「早市，3 個場地」「夜市，3 個場地」）格式相同，要排除。
 */
const DISTRICT_ROW = /^(?!(早市|夜市|黃昏市場|其他)，)\S+[區鄉鎮市]，(\d+ 個場地|尚無收錄場地|資料建置中)$/;

export class CountyPage {
  readonly page: Page;
  readonly districtRows: Locator;
  readonly listDistrictsButton: Locator;

  constructor(page: Page) {
    this.page = page;
    this.districtRows = page.getByRole('button', { name: DISTRICT_ROW });
    this.listDistrictsButton = page.getByRole('button', { name: /^列出 \d+ 個鄉鎮市區$/ });
  }

  async goto(code: string) {
    await this.page.goto(`/county/${code}`);
  }

  /** 畫面內的縣市標題（導覽列標題也是 heading，所以取副標題「…個鄉鎮市區」所在的那一個） */
  heading(name: string): Locator {
    return this.page.getByRole('heading', { name, exact: true }).last();
  }

  /** 標題下方的摘要：「中部・29 個鄉鎮市區・試點」 */
  summary(): Locator {
    return this.page.getByText(/^\S+・\d+ 個鄉鎮市區・(試點|資料建置中)$/);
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

  async openDistrict(name: string) {
    await this.districtRow(name).tap();
  }
}
