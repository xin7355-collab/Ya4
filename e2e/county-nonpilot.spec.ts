/**
 * 沒有收錄場地的縣市：顯示「資料建置中」，畫面上任何地方都不能出現「0」（避免讓人以為真的沒有市場）。
 * ADR-0019 起不分試點，看件數：示意資料只有臺中市有場地，所以屏東縣是「沒有資料」的例子。
 * 檔名沿用 ADR-0019 之前的「非試點縣市」：改檔名會被品質底線當成刪掉測試（CONSTRAINTS.md：不為搬檔開例外）。
 */
import type { Page } from '@playwright/test';

import { expect, test } from './fixtures';
import { EMPTY_COUNTY } from './support/demo';
import { STANDALONE_ZERO } from './support/text';

/** 無障礙樹（看得到的文字＋按鈕／圖片的名稱）裡含有單獨「0」的行；略過深層連結的網址行 */
async function zeroLines(page: Page): Promise<string[]> {
  const snapshot = await page.locator('body').ariaSnapshot();
  return snapshot
    .split('\n')
    .filter((line) => !/^\s*- \/url:/.test(line))
    .filter((line) => STANDALONE_ZERO.test(line));
}

test.describe(`沒有資料的縣市（${EMPTY_COUNTY.name}）`, () => {
  test('/county/10013 顯示資料建置中，且沒有任何「0」件數', async ({ page, county }) => {
    await county.goto(EMPTY_COUNTY.code);
    await expect(page.getByRole('heading', { name: `${EMPTY_COUNTY.name}資料建置中`, exact: true })).toBeVisible();
    await expect(county.summary()).toHaveText(new RegExp(`${EMPTY_COUNTY.districtCount} 個鄉鎮市區・資料建置中$`));
    await expect(page.getByRole('button', { name: '回到地圖', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '我要投稿', exact: true })).toBeVisible();
    // 沒資料的縣市不顯示時段 chip、分類磚、地圖標記
    await expect(page.getByRole('button', { name: '全部時段', exact: true })).toHaveCount(0);
    await expect(page.getByText('依營業時段', { exact: true })).toHaveCount(0);
    await expect(county.mapMarkers).toHaveCount(0);
    await expect(page.getByRole('img', { name: `${EMPTY_COUNTY.name}鄉鎮市區地圖，資料建置中。` })).toBeVisible();

    expect(await zeroLines(page), '收合狀態不得出現「0」').toEqual([]);

    await test.step('展開鄉鎮市區清單：每一列都是「資料建置中」，仍沒有「0」', async () => {
      await county.listDistrictsButton.tap();
      await expect(county.districtRows).toHaveCount(EMPTY_COUNTY.districtCount);
      await expect(page.getByRole('button', { name: /，資料建置中$/ })).toHaveCount(EMPTY_COUNTY.districtCount);
      expect(await zeroLines(page), '展開後不得出現「0」').toEqual([]);
    });
  });

  test('首頁縣市清單：沒資料的縣市不顯示件數，只顯示「建置中」', async ({ page, home }) => {
    await home.goto();
    const chip = page.getByRole('button', { name: `${EMPTY_COUNTY.name}，資料建置中`, exact: true });
    await expect(chip).toBeVisible();
    await expect(chip).toHaveText(`${EMPTY_COUNTY.name}建置中`);
  });
});
