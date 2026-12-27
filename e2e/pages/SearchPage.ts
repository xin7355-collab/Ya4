/**
 * 搜尋（modal）：縣市、鄉鎮市區、場地三組；台／臺互通。
 * 結果列的名稱＝標題＋副標題（ListRow 念在一起）：
 * - 縣市「臺中市 29 個鄉鎮市區」
 * - 鄉鎮市區「東區 臺中市」
 * - 場地「【示意】東區公有零售市場 臺中市東區 示意資料，非真實場地」；
 *   用別名找到、名稱看不出來的「【示意】南屯黃昏市場 臺中市南屯區・又稱「示意樹下市場」 示意資料，非真實場地」；
 *   暫停營業、已歇業的念完名稱就念狀態「【示意】清水港區夜市，已歇業，臺中市清水區，示意資料，非真實場地」
 */
import { expect, type Locator, type Page } from '@playwright/test';

import { escapeRegExp } from '../support/text';

export type SearchGroupTitle = '縣市' | '鄉鎮市區' | '場地';

export class SearchPage {
  readonly page: Page;
  readonly input: Locator;
  readonly countySection: Locator;
  readonly countyRows: Locator;
  readonly districtRows: Locator;
  readonly venueRows: Locator;
  /** 還沒輸入（或只有空白）時的提示 */
  readonly idle: Locator;
  readonly tooLongHint: Locator;
  readonly emptyHint: Locator;
  readonly goFindButton: Locator;
  readonly goSubmitButton: Locator;
  /** 場地查詢中的骨架（ListSkeleton） */
  readonly venuesLoading: Locator;
  /** 場地組裡的「沒有符合的場地。」（縣市或鄉鎮市區有結果、場地沒有時） */
  readonly noVenuesNote: Locator;

  constructor(page: Page) {
    this.page = page;
    this.input = page.getByRole('textbox', { name: '搜尋關鍵字' });
    this.countySection = this.groupHeading('縣市');
    // 「顯示全部 29 個鄉鎮市區」的格式也一樣，要排除
    this.countyRows = page.getByRole('button', { name: /^(?!顯示全部 )\S+ \d+ 個鄉鎮市區$/ });
    this.districtRows = page.getByRole('button', { name: /^\S+ \S+[縣市]$/ });
    this.venueRows = page.getByRole('button', {
      name: /^(\S+ |[^，]+，(暫停營業|已歇業)，)\S+?[縣市]\S*?[區鄉鎮市]( |，|・又稱「|$)/,
    });
    this.idle = page.getByText('想找哪裡？', { exact: true });
    this.tooLongHint = page.getByText('關鍵字最多 100 字，超過的部分不會搜尋。', { exact: true });
    this.emptyHint = page.getByText('試試縣市或區名，台／臺都可以。', { exact: true });
    this.goFindButton = page.getByRole('button', { name: '去找攤位篩選', exact: true });
    this.goSubmitButton = page.getByRole('button', { name: '沒收錄？看投稿說明', exact: true });
    this.venuesLoading = page.getByRole('progressbar', { name: '載入中', exact: true });
    this.noVenuesNote = page.getByText('沒有符合的場地。', { exact: true });
  }

  async goto() {
    await this.page.goto('/search');
    await expect(this.input).toBeVisible();
  }

  async searchFor(query: string) {
    await this.input.fill(query);
    await expect(this.input).toHaveValue(query);
  }

  groupHeading(title: SearchGroupTitle): Locator {
    return this.page.getByRole('heading', { name: title, exact: true });
  }

  /** 縣市結果列，例「臺中市 29 個鄉鎮市區」 */
  countyResult(name: string): Locator {
    return this.page.getByRole('button', { name: new RegExp(`^${escapeRegExp(name)} \\d+ 個鄉鎮市區$`) });
  }

  /** 場地結果列（名稱開頭） */
  venueResult(name: string): Locator {
    return this.page.getByRole('button', { name: new RegExp(`^${escapeRegExp(name)} `) });
  }

  /** 暫停營業、已歇業的場地結果列（名稱後面緊接狀態） */
  closedVenueResult(name: string, status: '暫停營業' | '已歇業'): Locator {
    return this.page.getByRole('button', { name: new RegExp(`^${escapeRegExp(name)}，${status}，`) });
  }

  /** 結果列裡看得到的狀態徽章 */
  statusBadge(status: '暫停營業' | '已歇業'): Locator {
    return this.page.getByLabel(`營業狀態：${status}`, { exact: true });
  }

  /** 「顯示全部 N 個…」按鈕 */
  showAllButton(unit: '縣市' | '鄉鎮市區' | '場地'): Locator {
    return this.page.getByRole('button', { name: new RegExp(`^顯示全部 \\d+ 個${unit}$`) });
  }

  /** 「顯示全部 N 個…」的 N */
  async showAllCount(unit: '縣市' | '鄉鎮市區' | '場地'): Promise<number> {
    const label = (await this.showAllButton(unit).textContent()) ?? '';
    const n = Number(/顯示全部 (\d+) 個/.exec(label)?.[1]);
    expect(Number.isInteger(n), `看不懂按鈕文字「${label}」`).toBe(true);
    return n;
  }

  /** 找不到、但認得出是哪裡時的第一顆按鈕：「看臺中市北區有哪些場地」 */
  openPlaceButton(place: string): Locator {
    return this.page.getByRole('button', { name: `看${place}有哪些場地`, exact: true });
  }

  /** 找不到時的標題「找不到「關鍵字」」 */
  emptyTitle(shown: string): Locator {
    return this.page.getByText(`找不到「${shown}」`, { exact: true });
  }

  /** upper 整個在 lower 的上方（排在前面） */
  async expectAbove(upper: Locator, lower: Locator) {
    const a = await upper.boundingBox();
    const b = await lower.boundingBox();
    expect(a, '上面那個沒有畫出來').not.toBeNull();
    expect(b, '下面那個沒有畫出來').not.toBeNull();
    expect(a!.y + a!.height).toBeLessThanOrEqual(b!.y + 1);
  }
}
