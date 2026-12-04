/**
 * 鄉鎮市區頁：營業時段分類磚（早市／黃昏市場／夜市／其他）＋場地卡片清單。
 */
import { expect, type Locator, type Page } from '@playwright/test';

import { escapeRegExp } from '../support/text';

export class DistrictPage {
  readonly page: Page;
  /** 清單／地圖模式切換（網頁版以 aria-selected 輸出選取狀態） */
  readonly listTab: Locator;
  readonly mapTab: Locator;
  /** 清單上的場地卡片（示意資料的場地名稱都以【示意】開頭） */
  readonly venueCards: Locator;

  constructor(page: Page) {
    this.page = page;
    this.listTab = page.getByRole('tab', { name: '清單', exact: true });
    this.mapTab = page.getByRole('tab', { name: '地圖模式', exact: true });
    this.venueCards = page.getByRole('button', { name: /^【示意】/ });
  }

  async goto(code: string) {
    await this.page.goto(`/district/${code}`);
  }

  heading(name: string): Locator {
    return this.page.getByRole('heading', { name, exact: true });
  }

  /** 時段分類磚，名稱如「早市，1 個場地」，選取後加「，已篩選」 */
  sessionTile(label: '早市' | '黃昏市場' | '夜市' | '其他'): Locator {
    return this.page.getByRole('button', { name: new RegExp(`^${label}(，|$)`) });
  }

  /** 場地卡片（無障礙名稱以場地名稱開頭，後面接區域、時段、攤費、招商…） */
  venueCard(name: string): Locator {
    return this.page.getByRole('button', { name: new RegExp(`^${escapeRegExp(name)}，`) });
  }

  /** 分類磚上的數字（「早市，1 個場地」→ 1） */
  async sessionTileCount(label: '早市' | '黃昏市場' | '夜市' | '其他'): Promise<number> {
    const name = (await this.sessionTile(label).getAttribute('aria-label')) ?? '';
    const m = name.match(/，(\d+) 個場地/);
    if (!m) throw new Error(`分類磚名稱格式不符：${name}`);
    return Number(m[1]);
  }

  async filterBySession(label: '早市' | '黃昏市場' | '夜市' | '其他') {
    await this.sessionTile(label).tap();
    await expect(this.sessionTile(label)).toHaveAccessibleName(/，已篩選$/);
    await expect(this.page.getByText(`篩選：${label}（再點一次分類可取消）`)).toBeVisible();
  }
}
