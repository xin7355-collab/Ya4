/**
 * 非試點縣市：顯示「資料建置中」，畫面上任何地方都不能出現「0」（避免讓人以為真的沒有市場）。
 */
import type { Page } from '@playwright/test';

import { expect, test } from './fixtures';
import { NON_PILOT } from './support/demo';
import { STANDALONE_ZERO } from './support/text';

/** 無障礙樹（看得到的文字＋按鈕／圖片的名稱）裡含有單獨「0」的行；略過深層連結的網址行 */
async function zeroLines(page: Page): Promise<string[]> {
  const snapshot = await page.locator('body').ariaSnapshot();
  return snapshot
    .split('\n')
    .filter((line) => !/^\s*- \/url:/.test(line))
    .filter((line) => STANDALONE_ZERO.test(line));
}

test.describe(`非試點縣市（${NON_PILOT.name}）`, () => {
  test('/county/10013 顯示資料建置中，且沒有任何「0」件數', async ({ page, county }) => {
    await county.goto(NON_PILOT.code);
    await expect(page.getByRole('heading', { name: `${NON_PILOT.name}資料建置中`, exact: true })).toBeVisible();
    await expect(county.summary()).toHaveText(new RegExp(`${NON_PILOT.districtCount} 個鄉鎮市區・資料建置中$`));
    await expect(page.getByRole('button', { name: '看臺中試點' })).toBeVisible();
    await expect(page.getByRole('img', { name: `${NON_PILOT.name}鄉鎮市區地圖，資料建置中。` })).toBeVisible();

    expect(await zeroLines(page), '收合狀態不得出現「0」').toEqual([]);

    await test.step('展開鄉鎮市區清單：每一列都是「資料建置中」，仍沒有「0」', async () => {
      await county.listDistrictsButton.tap();
      await expect(county.districtRows).toHaveCount(NON_PILOT.districtCount);
      await expect(page.getByRole('button', { name: /，資料建置中$/ })).toHaveCount(NON_PILOT.districtCount);
      expect(await zeroLines(page), '展開後不得出現「0」').toEqual([]);
    });
  });

  test('首頁縣市清單：非試點縣市不顯示件數，只顯示「建置中」', async ({ page, home }) => {
    await home.goto();
    const chip = page.getByRole('button', { name: `${NON_PILOT.name}，資料建置中`, exact: true });
    await expect(chip).toBeVisible();
    await expect(chip).toHaveText(`${NON_PILOT.name}建置中`);
  });
});
