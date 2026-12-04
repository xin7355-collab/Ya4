/**
 * 地圖模式（ROADMAP Phase 1「地圖模式」）：清單與地圖用同一份結果，切換清單／地圖不發新請求。
 * 數的是資料層呼叫（示意資料模式＝正式版的 RPC 次數，support/requestLog.ts）。
 * 網頁版沒有互動地圖（VenueMap.web 不回報可視範圍），所以網頁上不會有範圍查詢；
 * 手機上拖動地圖「停 400ms 才查、只留最新一個請求」由 Jest（supabase.test.ts）驗證，iPhone 實機待驗。
 */
import { expect, test } from './fixtures';
import { EAST_DISTRICT } from './support/demo';
import { installRequestLog, loggedCalls } from './support/requestLog';

test.describe('清單／地圖切換不發新請求', () => {
  test('找攤位：切到地圖再切回清單，請求不變、筆數相同', async ({ page, find }) => {
    await installRequestLog(page);
    await find.goto();
    const count = await find.resultCount();
    expect(count).toBeGreaterThan(0);
    const before = await loggedCalls(page);
    expect(before.some((c) => c.method === 'findVenues'), '確定有在記錄（載入時查過一次）').toBe(true);

    await find.switchTo('map');
    await expect(find.mapModeVenueLinks).toHaveCount(count);
    await find.switchTo('list');
    expect(await find.resultCount()).toBe(count);

    expect(await loggedCalls(page)).toEqual(before);
  });

  test('鄉鎮市區頁：切到地圖再切回清單，請求不變；地圖列出的場地＝清單的場地', async ({ page, district }) => {
    await installRequestLog(page);
    await district.goto(EAST_DISTRICT.code);
    await expect(district.heading(EAST_DISTRICT.name)).toBeVisible();
    await expect(district.listTab).toHaveAttribute('aria-selected', 'true');
    await expect(district.venueCards.first()).toBeVisible();
    const count = await district.venueCards.count();
    const before = await loggedCalls(page);
    expect(before.some((c) => c.method === 'listByDistrict'), '確定有在記錄（載入時查過一次）').toBe(true);

    await district.mapTab.tap();
    await expect(district.mapTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('button', { name: 'Google 地圖', exact: true })).toHaveCount(count);
    await district.listTab.tap();
    await expect(district.listTab).toHaveAttribute('aria-selected', 'true');
    await expect(district.venueCards).toHaveCount(count);

    expect(await loggedCalls(page)).toEqual(before);
  });
});
