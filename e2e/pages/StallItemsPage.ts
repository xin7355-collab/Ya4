/**
 * 我要賣什麼（ADR-0020）：輸入要賣的東西 → 三組（清冊上有人賣／沒有寫到／看不出來）＋還沒有清單的場地數。
 * 場地列和收藏、搜尋結果同一種（VenueListRow），按鈕名稱一段一段用「，」隔開，沒有的那一段不念：
 *   名稱，（暫停營業），（示意資料），縣市區，幾攤有賣／沒有寫到／看不出來，（清冊上寫：…），哪一天的清單，招商，截止日，說明的開頭
 */
import { expect, type Locator, type Page } from '@playwright/test';

import { escapeRegExp } from '../support/text';

export type StallGroupTitle = '清冊上有人賣' | '清冊上沒有寫到' | '資料看不出來';

/** 這一頁固定的免責（src/constants/attribution.ts 的 DISCLAIMER_STALL_ITEMS） */
export const STALL_ITEMS_DISCLAIMER =
  '攤位清單來自政府公開資料，是資料日期當時的情形，攤位常有變動；資訊僅供參考，擺攤前請向管理單位確認。';

export class StallItemsPage {
  readonly page: Page;
  readonly input: Locator;
  /** 還沒輸入（或只有空白）時的說明 */
  readonly idle: Locator;
  readonly tooLongHint: Locator;
  readonly punctuationHint: Locator;
  readonly offlineNote: Locator;
  /** 換字或換縣市時先留著上一次的結果，標「更新中…」 */
  readonly updating: Locator;
  readonly disclaimer: Locator;
  /** 「另有 N 個場地還沒有攤位清單。目前有攤位清單的：…」 */
  readonly noDataLine: Locator;
  /** 摘要下面「其中 2 個現在能報名擺攤，都在「資料看不出來」那一組。」（都沒有時不寫） */
  readonly recruitingLine: Locator;

  constructor(page: Page) {
    this.page = page;
    this.input = page.getByRole('textbox', { name: '要賣的東西' });
    this.idle = page.getByText('想賣什麼？', { exact: true });
    this.tooLongHint = page.getByText('營業項目最長 40 字，請寫短一點（例：地瓜球）。', { exact: true });
    this.punctuationHint = page.getByText('只有標點或空白，請輸入要查的東西（例：地瓜球）。', { exact: true });
    this.offlineNote = page.getByText('目前離線，要連上網路才能查攤位清冊。', { exact: true });
    this.updating = page.getByText('更新中…', { exact: true });
    this.disclaimer = page.getByLabel(`注意：${STALL_ITEMS_DISCLAIMER}`, { exact: true });
    this.noDataLine = page.getByText(/^(另有 \d+ 個場地還沒有攤位清單。)?目前有攤位清單的：/);
    this.recruitingLine = page.getByText(/^其中 \d+ 個現在能報名擺攤/);
  }

  async goto(params: { q?: string; county?: string } = {}) {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined) as [string, string][]);
    const query = qs.toString();
    await this.page.goto(`/stall-items${query ? `?${query}` : ''}`);
    await expect(this.input).toBeVisible();
  }

  async searchFor(text: string) {
    await this.input.fill(text);
    await expect(this.input).toHaveValue(text);
  }

  /** 摘要「「地瓜球」：1 個場地的清冊上有人賣、…」 */
  summary(text: string): Locator {
    return this.page.getByText(new RegExp(`^「${escapeRegExp(text)}」：`));
  }

  /** 組標題「清冊上有人賣（1）」 */
  groupHeading(title: StallGroupTitle, total: number): Locator {
    return this.page.getByRole('heading', { name: `${title}（${total}）`, exact: true });
  }

  /** 任何一組的標題（不管幾個場地） */
  anyGroupHeading(title: StallGroupTitle): Locator {
    return this.page.getByRole('heading', { name: new RegExp(`^${escapeRegExp(title)}（\\d+）$`) });
  }

  /** 場地列（名稱開頭） */
  venueRow(name: string): Locator {
    return this.page.getByRole('button', { name: new RegExp(`^${escapeRegExp(name)}，`) });
  }

  /** 一組裡列出來的場地，由上到下 */
  rows(title: StallGroupTitle): Locator {
    return this.page.getByRole('list', { name: title, exact: true }).getByRole('button');
  }

  /** 範圍 chip（「全國」「臺中市 4 個場地」） */
  chip(name: string): Locator {
    return this.page.getByRole('button', { name: new RegExp(`^${escapeRegExp(name)}( |$)`) });
  }

  /** 「看不出來」那組的展開鈕 */
  unknownToggle(): Locator {
    return this.page.getByRole('button', { name: /^(顯示這 \d+ 個場地|收合)$/ });
  }
}
