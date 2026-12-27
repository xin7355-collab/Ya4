/**
 * 出現以後可以點的東西不再移動（APP_SPEC §3.4）。
 *
 * 修好之前的樣子（2026-12-26）：
 * - 場地頁的攤位清單是另一個查詢，晚一步插在「地點與聯絡」上面，把「打電話」往下推 573～958 像素；剛好在那一刻
 *   點下去會點到清單上的「大腸包小腸」。CI 的「場地頁的打電話…」因此偶爾第一次失敗、重跑才過。
 * - 縣市頁的件數回來時，分類磚下面整段往下推 840 像素；鄉鎮市區頁的「清單／地圖模式」、首頁的縣市清單也會移。
 *
 * 示意資料每個請求都是 120 毫秒，一起送就同時回來，看不出先後 → 每一頁輪流讓其中一個請求晚 700 毫秒才回來。
 */
import type { Locator, Page } from '@playwright/test';

import { expect, test } from './fixtures';
import { DEMO_COUNTY, EAST_MARKET, SHALU_BARE, XITUN_FAIR } from './support/demo';
import { installShiftLog, shiftedElements } from './support/layoutShift';
import { installRequestLog, loggedCalls } from './support/requestLog';

const SLOW_MS = 700;

/** 讓 slow 這個請求晚一點回來，打開 path，等 ready（那個請求回來才看得到的東西）出現，再確認沒有東西移動過 */
async function expectNothingMoves(page: Page, path: string, slow: string, ready: Locator) {
  await installShiftLog(page);
  await installRequestLog(page, { delayMs: { [slow]: SLOW_MS } });
  await page.goto(path);
  await expect(ready).toBeVisible();
  expect((await loggedCalls(page, slow)).length, `${path} 要真的有送 ${slow}，不然等於沒測`).toBeGreaterThan(0);
  await page.waitForTimeout(400); // 晚一兩格才移動的也要看到
  expect(await shiftedElements(page), `${path}：${slow} 晚回來時，有東西出現以後又移動`).toEqual([]);
}

test.describe('出現以後可以點的東西不再移動', () => {
  test('場地頁：攤位清單比場地資料晚回來，先放骨架；清單到了才列「打電話」', async ({ page, venue }) => {
    await installShiftLog(page);
    await installRequestLog(page, { delayMs: { getVenueStallLists: SLOW_MS } });
    await venue.goto(XITUN_FAIR.id);
    await expect(venue.heading(XITUN_FAIR.name)).toBeVisible();
    // 還不知道有沒有清單：下面放骨架，不先列「打電話」（列了會被清單推走）；底部行動列照樣可以先打
    await expect(page.getByRole('progressbar', { name: '載入中' })).toBeVisible();
    await expect(venue.callButton).toHaveCount(0);
    await expect(venue.actionBar).toBeVisible();

    await expect(venue.sectionHeading('攤位營業項目')).toBeVisible();
    await expect(venue.callButton).toBeVisible();
    await expect(page.getByRole('progressbar', { name: '載入中' })).toHaveCount(0);
    await page.waitForTimeout(400);
    expect(await shiftedElements(page)).toEqual([]);
  });

  test('場地頁：場地資料比攤位清單晚回來', async ({ page, venue }) => {
    await expectNothingMoves(page, `/venue/${EAST_MARKET.id}`, 'getVenue', venue.sectionHeading('資料來源'));
  });

  // findVenues＝地圖上的場地標記
  for (const slow of ['countsByCounty', 'countsByDistrict', 'findVenues'] as const) {
    test(`縣市頁：${slow} 晚回來`, async ({ page, county }) => {
      const ready = slow === 'countsByDistrict' ? county.emptyDistrictsToggle : county.mapMarkers.first();
      await expectNothingMoves(page, `/county/${DEMO_COUNTY.code}`, slow, ready);
    });
  }

  // 沙鹿區有一個還不知道是哪一類的場地：件數回來時，分類磚下面會多一行說明
  for (const slow of ['countsByDistrict', 'listByDistrict'] as const) {
    test(`鄉鎮市區頁：${slow} 晚回來`, async ({ page, district }) => {
      await expectNothingMoves(page, `/district/${SHALU_BARE.district.code}`, slow, district.venueCard(SHALU_BARE.name));
    });
  }

  test('首頁：縣市件數晚回來', async ({ page, home }) => {
    await expectNothingMoves(page, '/', 'countsByCounty', home.marker(DEMO_COUNTY.name));
  });

  test('首頁：「招商中 N 處」晚回來', async ({ page }) => {
    await expectNothingMoves(page, '/', 'findVenues', page.getByRole('button', { name: /^招商中 \d+ 處，/ }));
  });
});
