/**
 * 首頁「招商中 N 處／最快哪天截止」（APP_SPEC §4.1；src/lib/homeShortcuts.ts、src/features/map/HomeShortcuts.tsx）。
 *
 * 以前要進「找攤位」再打開「只看招商中」才知道哪裡在招、哪天截止。
 * 示意資料：6 個場地招商中（西屯假日創意市集 12/10 17:00 截止、東區公有零售市場 12/31 12:00 截止，其他沒寫截止或是常態招商）。
 */
import { expect, test } from './fixtures';
import { startAppOfflineOnNextLoad } from './support/appLifecycle';
import { DEMO_COUNTY, EAST_MARKET, XITUN_FAIR } from './support/demo';
import { emulateFontScale, installFontScale, LARGEST_ACCESSIBILITY_SCALE } from './support/fontScale';
import { findHorizontalOverflow, stillBox, visualLineCount } from './support/layout';
import { installRequestLog, loggedCalls } from './support/requestLog';
import { readQueryCache } from './support/storage';

const tw = (local: string) => new Date(`${local}+08:00`);

test.describe('首頁：招商中幾處、最快哪天截止', () => {
  test('按了打開找攤位，只列招商中的、快截止的在前；和首頁是同一份清單，不再送請求', async ({ page, home, find }) => {
    await page.clock.install({ time: tw('2026-12-04T12:00:00') });
    await installRequestLog(page);
    await home.goto();
    await expect(home.recruitingShortcut).toHaveAccessibleName('招商中 6 處，最快 12/10 截止');
    expect(await loggedCalls(page, 'findVenues')).toHaveLength(1);

    await home.recruitingShortcut.tap();
    await expect(page).toHaveURL(/\/explore$/);
    await expect(find.status).toContainText('全台・快截止的排前面・已顯示 6 筆');
    await expect(page.getByRole('button', { name: '只看招商中，開啟，已選取', exact: true })).toBeVisible();
    const labels = await find.venueCardLabels();
    expect(labels[0]).toMatch(new RegExp(`^${XITUN_FAIR.name}，`));
    expect(labels[1]).toMatch(new RegExp(`^${EAST_MARKET.name}，`));
    expect(await loggedCalls(page, 'findVenues')).toHaveLength(1);
  });

  test('之前在找攤位選過的縣市、地圖模式都清掉：按進去的筆數和首頁寫的一樣', async ({ page, home, find }) => {
    await page.clock.install({ time: tw('2026-12-04T12:00:00') });
    await find.goto();
    await page.getByRole('button', { name: /^只看合法性已查證，/ }).tap();
    await find.filterChip('星期').tap();
    await find.optionRadio('週一').tap();
    await find.waitForSettled();
    await find.switchTo('map');
    await page.getByRole('tab', { name: '地圖', exact: true }).tap();

    await home.recruitingShortcut.tap();
    await expect(find.status).toContainText('全台・快截止的排前面・已顯示 6 筆');
    await expect(find.filterChip('星期')).toHaveAccessibleName('星期，不限');
    await expect(find.filterChip('只看合法性已查證')).toHaveAccessibleName('只看合法性已查證，不限');
    await expect(find.venueCard(XITUN_FAIR.name)).toBeInViewport();
  });

  test.describe('開了定位', () => {
    // 東區公有零售市場旁邊
    test.use({ geolocation: { longitude: 120.6982, latitude: 24.1381 }, permissions: ['geolocation'] });

    test('按進去照距離排（近的在前），場地還是同一批、一樣多', async ({ page, home, find }) => {
      await page.clock.install({ time: tw('2026-12-04T12:00:00') });
      await home.goto();
      await expect(home.recruitingShortcut).toHaveAccessibleName('招商中 6 處，最快 12/10 截止');
      await home.recruitingShortcut.tap();
      await expect(find.status).toContainText('全台・依距離排序・已顯示 6 筆');
      await find.waitForSettled(); // 拿到位置、還在重新查的那一下，列的是照截止日排的舊清單
      const labels = await find.venueCardLabels();
      expect(labels[0]).toMatch(new RegExp(`^${EAST_MARKET.name}，`));
      expect(labels.filter((l) => l.startsWith(`${XITUN_FAIR.name}，`))).toHaveLength(1);
    });
  });

  test('旁邊的「找這週可以擺的地方」照舊：打開找攤位，不加條件', async ({ page, home, find }) => {
    await page.clock.install({ time: tw('2026-12-04T12:00:00') });
    await home.goto();
    await home.findShortcut.tap();
    await expect(page).toHaveURL(/\/explore$/);
    await expect(find.status).toContainText('全台・能報名、有攤位費的優先・已顯示 13 筆');
  });

  test('前一天寫「最快明天截止」、當天「最快今天截止」；過了就換下一個、少算一處', async ({ page, home }) => {
    await page.clock.install({ time: tw('2026-12-09T09:00:00') });
    await home.goto();
    await expect(home.recruitingShortcut).toHaveAccessibleName('招商中 6 處，最快明天截止');
    await page.clock.setSystemTime(tw('2026-12-10T09:00:00'));
    await page.reload();
    await expect(home.recruitingShortcut).toHaveAccessibleName('招商中 6 處，最快今天截止');
    await page.clock.setSystemTime(tw('2026-12-11T09:00:00'));
    await page.reload();
    await expect(home.recruitingShortcut).toHaveAccessibleName('招商中 5 處，最快 12/31 截止');
  });

  test('飛航模式重開 App：存的清單過了截止日的不算；從來沒讀過時不寫件數，照樣可以按', async ({ page, home, find }) => {
    await page.clock.install({ time: tw('2026-12-09T12:00:00') });
    await home.goto();
    await expect(home.recruitingShortcut).toHaveAccessibleName('招商中 6 處，最快明天截止');
    await expect.poll(() => readQueryCache(page)).toContain('"recruitmentLastDay":"2026-12-10"');

    await startAppOfflineOnNextLoad(page);
    await page.clock.setSystemTime(tw('2026-12-11T12:00:00'));
    await page.reload();
    await expect(home.recruitingShortcut).toHaveAccessibleName('招商中 5 處，最快 12/31 截止');

    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await expect(home.title).toBeVisible();
    await expect(home.recruitingShortcut).toHaveAccessibleName('只看招商中，現在可以報名');
    await home.recruitingShortcut.tap();
    await expect(page.getByRole('button', { name: '只看招商中，開啟，已選取', exact: true })).toBeVisible();
    await expect(find.status).toHaveCount(0);
  });

  // 首頁疊在底下（_layout.tsx 的 anchor）；同時最多送 2 個請求，首頁先讀的話場地頁要排在後面等
  test('從連結直接打開場地頁：看不到首頁就不讀；回到首頁才讀', async ({ page, home, venue }) => {
    await page.clock.install({ time: tw('2026-12-04T12:00:00') });
    await installRequestLog(page);
    await venue.goto(EAST_MARKET.id);
    await expect(venue.actionBar).toBeVisible();
    // 對照：首頁真的疊在底下（縣市件數是它讀的）
    await expect.poll(async () => (await loggedCalls(page, 'countsByCounty')).length).toBe(1);
    expect(await loggedCalls(page, 'findVenues')).toHaveLength(0);

    await page.getByLabel('攤販人生, back', { exact: true }).tap();
    await expect(home.recruitingShortcut).toHaveAccessibleName('招商中 6 處，最快 12/10 截止');
    expect(await loggedCalls(page, 'findVenues')).toHaveLength(1);
  });

  test('並排、一樣高、按得到；窄螢幕時左邊的字斷成兩行，地圖不會被推下去', async ({ page, home }) => {
    await page.clock.install({ time: tw('2026-12-04T12:00:00') });
    await home.goto();
    await expect(home.marker(DEMO_COUNTY.name)).toBeVisible();
    const left = await stillBox(home.findShortcut, '「找這週可以擺的地方」沒有畫出來');
    const right = await stillBox(home.recruitingShortcut, '「招商中 N 處」沒有畫出來');
    expect(right.y).toBe(left.y);
    expect(right.height).toBe(left.height);
    expect(right.x).toBeGreaterThan(left.x + left.width);
    expect(right.height).toBeGreaterThanOrEqual(44);
    // 加這顆之前是 48：再高地圖就被推出畫面
    expect(right.height).toBeLessThanOrEqual(60);
    const narrow = page.viewportSize()!.width < 375;
    expect(await visualLineCount(home.findShortcut, narrow ? '找這週可以\n擺的地方' : '找這週可以擺的地方')).toBe(narrow ? 2 : 1);
    const overflow = await findHorizontalOverflow(page);
    expect(overflow.offenders, `超出 ${overflow.viewportWidth}px 視窗的元素`).toEqual([]);
  });

  // layout-shift.spec.ts 只看上下有沒有被推走；這裡看左右
  test('件數晚回來：右邊那顆的位置和寬度都不變', async ({ page, home }) => {
    await page.clock.install({ time: tw('2026-12-04T12:00:00') });
    await installRequestLog(page, { delayMs: { findVenues: 1500 } });
    await home.goto();
    await expect(home.recruitingShortcut).toHaveAccessibleName('只看招商中，現在可以報名');
    const before = await stillBox(home.recruitingShortcut, '「只看招商中」沒有畫出來');
    await expect(home.recruitingShortcut).toHaveAccessibleName('招商中 6 處，最快 12/10 截止');
    expect(await stillBox(home.recruitingShortcut, '「招商中 N 處」沒有畫出來')).toEqual(before);
  });

  test('字放到最大：兩顆上下排，各佔一整列', async ({ page, home }) => {
    await page.clock.install({ time: tw('2026-12-04T12:00:00') });
    await installFontScale(page, LARGEST_ACCESSIBILITY_SCALE);
    await home.goto();
    await expect(home.recruitingShortcut).toHaveAccessibleName('招商中 6 處，最快 12/10 截止');
    await emulateFontScale(page, LARGEST_ACCESSIBILITY_SCALE);
    const top = await stillBox(home.findShortcut, '「找這週可以擺的地方」沒有畫出來');
    const bottom = await stillBox(home.recruitingShortcut, '「招商中 N 處」沒有畫出來');
    expect(bottom.y).toBeGreaterThanOrEqual(top.y + top.height);
    expect(bottom.width).toBe(top.width);
  });
});
