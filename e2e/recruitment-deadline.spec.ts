/**
 * 卡片寫出招商哪天截止；「只看招商中」時快截止的排前面（APP_SPEC §4.0、§4.5）。
 *
 * 以前清單只寫「招商中」、照名稱排，要一張一張點進場地頁才知道哪一個快截止了。
 * 示意資料：西屯假日創意市集 12/10 17:00 截止、東區公有零售市場 12/31 12:00 截止，其他招商中的沒寫截止或是常態招商。
 *
 * 截止日是伺服器算好的，手機裡存的清單最多用 7 天（離線看到的就是那一份）：過了那一天不能還寫「招商中」。
 */
import type { Page } from '@playwright/test';

import { expect, test } from './fixtures';
import { startAppOfflineOnNextLoad } from './support/appLifecycle';
import { DEMO_COUNTY, EAST_FARMERS, EAST_MARKET, XITUN_FAIR } from './support/demo';
import { findHorizontalOverflow } from './support/layout';
import { readQueryCache } from './support/storage';

const tw = (local: string) => new Date(`${local}+08:00`);

/** 卡片裡「招商中」與截止日兩個字的位置：在同一行（高度重疊），而且截止日在右邊 */
async function expectSameLine(page: Page, venueName: string, badge: string, deadline: string) {
  const card = page.getByRole('button', { name: new RegExp(`^${venueName}，`) });
  const [a, b] = await Promise.all([
    card.getByText(badge, { exact: true }).boundingBox(),
    card.getByText(deadline, { exact: true }).boundingBox(),
  ]);
  if (!a || !b) throw new Error(`${venueName}：看不到「${badge}」或「${deadline}」`);
  expect(Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y), '兩個在同一行').toBeGreaterThan(8);
  expect(b.x, '截止日在徽章右邊').toBeGreaterThan(a.x + a.width - 1);
}

test.describe('招商哪天截止', () => {
  test('找攤位「只看招商中」：快截止的排前面、卡片寫哪天截止；沒寫截止的在後面、只有狀態；關掉就照名稱', async ({ page, find }) => {
    await page.clock.install({ time: tw('2026-12-04T12:00:00') });
    await find.goto();
    await expect(find.status).toContainText('全台・依名稱排序');

    const recruiting = page.getByRole('button', { name: '只看招商中，不限', exact: true });
    await recruiting.tap();
    await expect(find.status).toContainText('全台・快截止的排前面');
    // 「更新中…」的時候清單還是上一組條件的
    await find.waitForSettled();
    await expect(find.venueCard(XITUN_FAIR.name), '最前面的那一張要看得到，不是捲到上面去了').toBeInViewport();
    const labels = await find.venueCardLabels();
    expect(labels[0]).toMatch(new RegExp(`^${XITUN_FAIR.name}，.*，招商中，2026 年 12 月 10 日截止，`));
    expect(labels[1]).toMatch(new RegExp(`^${EAST_MARKET.name}，.*，招商中，2026 年 12 月 31 日截止，`));
    expect(labels.length).toBeGreaterThan(2);
    for (const l of labels.slice(2)) {
      expect(l).toMatch(/，(招商中|常態招商)，/);
      expect(l).not.toContain('截止');
    }
    await expectSameLine(page, XITUN_FAIR.name, '招商中', '12/10（四）截止');
    await expectSameLine(page, EAST_MARKET.name, '招商中', '12/31（四）截止');
    const overflow = await findHorizontalOverflow(page);
    expect(overflow.offenders, `超出 ${overflow.viewportWidth}px 視窗的元素`).toEqual([]);

    await page.getByRole('button', { name: '只看招商中，開啟，已選取', exact: true }).tap();
    await expect(find.status).toContainText('全台・依名稱排序');
    await find.waitForSettled();
    const names = (await find.venueCardLabels()).map((l) => l.split('，')[0]);
    expect(names).toEqual([...names].sort());
  });

  test('鄉鎮市區清單：前一天寫「明天截止」、當天寫「今天截止」、隔天換成「已截止」；場地頁照樣寫到幾點', async ({ page, district, venue }) => {
    await page.clock.install({ time: tw('2026-12-09T09:00:00') });
    await district.goto(XITUN_FAIR.district.code);
    const card = district.venueCard(XITUN_FAIR.name);
    await expect(card).toHaveAccessibleName(/，招商中，明天截止，/);
    await expect(card.getByText('明天截止', { exact: true })).toBeVisible();

    await page.clock.setSystemTime(tw('2026-12-10T09:00:00'));
    await page.reload();
    await expect(card).toHaveAccessibleName(/，招商中，今天截止，/);
    await card.tap();
    await expect(page.getByText('12/10（四）17:00 截止，今天截止', { exact: true })).toBeVisible();
    await expect(venue.applyButton).toBeVisible();

    await page.goBack();
    await page.clock.setSystemTime(tw('2026-12-11T09:00:00'));
    await page.reload();
    await expect(card).toHaveAccessibleName(/，已截止，/);
    await expect(card).not.toHaveAccessibleName(/招商中|天截止|12 月 10 日/);
  });

  test('縣市頁的地圖摘要卡：招商中旁邊也寫哪天截止，讀螢幕軟體念年月日', async ({ page, county }) => {
    await page.clock.install({ time: tw('2026-12-04T12:00:00') });
    await county.goto(DEMO_COUNTY.code);
    await county.expectLoaded(DEMO_COUNTY.name);
    await county.openVenueMarker(EAST_MARKET.name);
    await expect(county.bottomCard.getByText('招商中', { exact: true })).toBeVisible();
    await expect(county.bottomCard.getByText('12/31（四）截止', { exact: true })).toBeVisible();
    await expect(county.bottomCard.getByLabel('2026 年 12 月 31 日截止', { exact: true })).toBeVisible();

    // 對照：沒有招商資料的場地，兩個都不出現
    await page.reload();
    await county.expectLoaded(DEMO_COUNTY.name);
    await county.openVenueMarker(EAST_FARMERS.name);
    await expect(county.bottomCard.getByLabel(/^合法性(：|未查證)/)).toBeVisible();
    await expect(county.bottomCard.getByText(/截止/)).toHaveCount(0);
  });

  test('飛航模式重開 App，存的清單過了截止日：不再寫「招商中」，寫「12/10（四）已截止」，不掛「已截止」徽章', async ({
    page,
    district,
    network,
  }) => {
    await page.clock.install({ time: tw('2026-12-09T12:00:00') });
    await district.goto(XITUN_FAIR.district.code);
    const card = district.venueCard(XITUN_FAIR.name);
    await expect(card).toHaveAccessibleName(/，招商中，明天截止，/);
    await expect.poll(() => readQueryCache(page)).toContain('"recruitmentLastDay":"2026-12-10"');

    // 截止當天：還可以報名（到幾點看場地頁）
    await page.clock.setSystemTime(tw('2026-12-10T08:00:00'));
    await startAppOfflineOnNextLoad(page);
    await page.reload();
    await expect(network.root).toContainText('目前離線，顯示上次儲存的資料');
    await expect(card).toHaveAccessibleName(/，招商中，今天截止，/);

    // 隔天：手機裡還是那一份
    await page.clock.setSystemTime(tw('2026-12-11T08:00:00'));
    await page.reload();
    await expect(network.root).toContainText('目前離線，顯示上次儲存的資料');
    await expect(card).toHaveAccessibleName(/，2026 年 12 月 10 日已截止，/);
    await expect(card.getByText('12/10（四）已截止', { exact: true })).toBeVisible();
    await expect(card.getByText('招商中', { exact: true })).toHaveCount(0);
    // 現在是什麼狀態要重新讀才知道（可能另外有常態招商），不能掛「已截止」徽章
    await expect(card.getByText('已截止', { exact: true })).toHaveCount(0);
  });
});
