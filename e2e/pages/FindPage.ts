/**
 * 找攤位（explore 分頁）：底部篩選 chip 列＋清單／地圖切換。
 * 狀態文字「全台・依名稱排序・已顯示 N 筆」（選了縣市是「臺中市・…」），N 是目前查詢結果的筆數：
 * 清單模式在清單頂端；地圖模式在底部操作列（即使同時顯示「使用我的位置」提示也要看得到）。
 */
import { expect, type Locator, type Page } from '@playwright/test';

import { escapeRegExp } from '../support/text';

const STATUS = /已顯示 (\d+) 筆/;

export class FindPage {
  readonly page: Page;
  readonly title: Locator;
  readonly status: Locator;
  readonly updating: Locator;
  readonly listModeTab: Locator;
  readonly mapModeTab: Locator;
  /** 網頁版地圖模式（不打包 react-native-maps）每個場地一列，每列各有一個「Google 地圖」外部連結 */
  readonly mapModeVenueLinks: Locator;
  readonly webMapNotice: Locator;
  /** 還沒決定定位權限時，操作列的「使用我的位置（距離篩選）」（按了才向瀏覽器要位置） */
  readonly locateButton: Locator;
  /** 拒絕定位後的說明（網頁版是文字，不是按鈕：網頁沒有系統設定可以開） */
  readonly locationOffHint: Locator;

  constructor(page: Page) {
    this.page = page;
    this.title = page.getByRole('heading', { name: '找攤位', exact: true });
    this.status = page.getByText(STATUS);
    this.updating = page.getByText('更新中…', { exact: true });
    this.listModeTab = page.getByRole('tab', { name: '清單模式' });
    this.mapModeTab = page.getByRole('tab', { name: '地圖模式' });
    this.mapModeVenueLinks = page.getByRole('button', { name: 'Google 地圖', exact: true });
    this.webMapNotice = page.getByText('網頁版不提供互動地圖', { exact: false });
    this.locateButton = page.getByRole('button', { name: /使用我的位置/ });
    this.locationOffHint = page.getByText('未開啟定位，已隱藏距離篩選', { exact: true });
  }

  async goto() {
    await this.page.goto('/explore');
    await expect(this.title).toBeVisible();
    await this.waitForSettled();
  }

  /** 查詢結束：狀態文字出現且沒有「搜尋中／更新中」 */
  async waitForSettled() {
    await expect(this.status).toBeVisible();
    await expect(this.updating).toBeHidden();
  }

  async resultCount(): Promise<number> {
    await this.waitForSettled();
    const m = ((await this.status.textContent()) ?? '').match(STATUS);
    if (!m) throw new Error('找不到「已顯示 N 筆」狀態文字');
    return Number(m[1]);
  }

  filterChip(label: '縣市' | '星期' | '距離' | '攤位費上限' | '可擺類別' | '時段' | '只看合法性已查證'): Locator {
    return this.page.getByRole('button', { name: new RegExp(`^${label}，`) });
  }

  /**
   * 設了條件時的說明：「全台有 1 個場地還沒有攤位費資料，不會出現。」「臺中市 119 個場地都還沒有攤位費資料，所以沒有結果。」
   * 清單模式在狀態文字下面，地圖模式在操作列
   */
  coverageNote(text: string): Locator {
    return this.page.getByText(text, { exact: true });
  }

  /** 「時段」選單勾一個分類後按「完成」（可多選，不會自動關閉） */
  async chooseSession(label: '早市' | '黃昏市場' | '夜市') {
    await this.filterChip('時段').tap();
    await this.page.getByRole('checkbox', { name: label, exact: true }).tap();
    await this.page.getByRole('button', { name: '完成', exact: true }).tap();
    await expect(this.page.getByRole('button', { name: '完成', exact: true })).toBeHidden();
    await expect(this.filterChip('時段')).toHaveAccessibleName(`時段，${label}，已選取`);
  }

  /** 選一個縣市（選單自動關閉） */
  async chooseCounty(countyName: string) {
    await this.filterChip('縣市').tap();
    await this.countyRadio(countyName).tap();
    await expect(this.countyRadio(countyName)).toBeHidden();
    await this.waitForSettled();
  }

  /** 有任何條件時，篩選列最前面的「清除」 */
  get clearButton(): Locator {
    return this.page.getByRole('button', { name: '清除，不限', exact: true });
  }

  /** 篩選選單裡的單選項目（網頁版以 aria-checked 輸出選取狀態） */
  optionRadio(option: string): Locator {
    return this.page.getByRole('radio', { name: option, exact: true });
  }

  /**
   * 「縣市」選單的選項：名稱是「臺北市，資料建置中」「臺中市，13 個場地」；
   * 縣市件數還沒讀到時只有「臺北市」（不說有沒有資料），所以比對開頭。
   */
  countyRadio(countyName: string): Locator {
    return this.page.getByRole('radio', { name: new RegExp(`^${countyName}(，|$)`) });
  }

  /** 點選單上方的遮罩關閉（點左上角：選單本身蓋住畫面中間時，點中間會點到選單） */
  async closeSheet() {
    await this.page.getByRole('button', { name: '關閉選項', exact: true }).tap({ position: { x: 8, y: 8 } });
  }

  /** 開啟篩選 chip 的底部選單並選一個單選項目（選了會自動關閉） */
  async chooseOption(label: '星期' | '距離' | '攤位費上限', option: string) {
    await this.filterChip(label).tap();
    const radio = this.page.getByRole('radio', { name: option, exact: true });
    await expect(radio).toBeVisible();
    await radio.tap();
    await expect(radio).toBeHidden();
    await expect(this.filterChip(label)).toHaveAccessibleName(new RegExp(`^${label}，.+，已選取$`));
  }

  /**
   * 清單裡的場地卡片（目前渲染出來的；清單可能虛擬化，筆數以狀態文字為準）。
   * 無障礙名稱「名稱，臺中市・北屯區，…」；有定位時地區後面多一段距離「臺中市・北屯區・1.2 公里，…」
   */
  venueCards(): Locator {
    return this.page.getByRole('button', { name: /^.+，臺中市・[^，]+，/ });
  }

  /** 某一個場地的卡片（要在畫面上才有：清單是虛擬化的） */
  venueCard(name: string): Locator {
    return this.page.getByRole('button', { name: new RegExp(`^${escapeRegExp(name)}，`) });
  }

  /**
   * 目前渲染出來的卡片的無障礙名稱，依畫面由上到下。
   * 要照位置排：FlashList 會重複利用格子、用絕對定位擺，換條件以後 HTML 裡的先後不是畫面上的先後。
   */
  async venueCardLabels(): Promise<string[]> {
    return this.venueCards().evaluateAll((els) =>
      els
        .map((e) => ({ label: e.getAttribute('aria-label') ?? '', top: e.getBoundingClientRect().top }))
        .sort((a, b) => a.top - b.top)
        .map((c) => c.label),
    );
  }

  /**
   * 切換清單／地圖：切換鈕要輸出 aria-selected（E2E.md 發現 1；react-native-web 不轉換 accessibilityState），
   * 畫面內容也要跟著換：地圖模式出現「網頁版不提供互動地圖」說明，清單模式出現狀態文字。
   */
  async switchTo(mode: 'list' | 'map') {
    const [on, off] = mode === 'list' ? [this.listModeTab, this.mapModeTab] : [this.mapModeTab, this.listModeTab];
    await on.tap();
    await expect(on).toHaveAttribute('aria-selected', 'true');
    await expect(off).toHaveAttribute('aria-selected', 'false');
    if (mode === 'map') {
      await expect(this.webMapNotice).toBeVisible();
    } else {
      await expect(this.webMapNotice).toBeHidden();
      await expect(this.status).toBeVisible();
    }
  }
}
