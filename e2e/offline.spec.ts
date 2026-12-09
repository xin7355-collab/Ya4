/**
 * 離線與資料無法更新（ADR-0016、DESIGN §5.10、APP_SPEC §3.4）。
 *
 * 用 Playwright 的 setOffline 斷網：瀏覽器的 navigator.onLine 變 false 並送出 offline 事件，
 * 和 expo-network 網頁版聽的是同一組；示意資料模式離線時也回「連不上伺服器」（src/services/repositories/mock.ts）。
 *
 * 網頁預覽的限制（ADR-0016「已知限制」）：頁面程式是分開下載的，離線後第一次打開的頁面打不開。
 * 所以每個測試都先在有網路時打開會用到的頁面（同一個分頁、不重新整理），再斷網。iPhone App 沒有這個限制。
 * 修好之前的樣子：離線後搜尋頁的「場地」一直是載入骨架；iPhone 上每個查詢重試約 7 秒才失敗，而且完全沒有橫幅。
 */
import type { Page } from '@playwright/test';

import { expect, test } from './fixtures';
import { findHorizontalOverflow } from './support/layout';
import { EAST_DISTRICT, EAST_FARMERS, EAST_MARKET, DEMO_COUNTY, XITUN_FAIR } from './support/demo';
import { escapeRegExp } from './support/text';

const tab = (page: Page, name: '找攤位' | '我的') => page.getByRole('tab', { name });

test.describe('離線時的畫面', () => {
  test('場地頁：離線後說明顯示的是幾點讀到的資料；按重試還是離線會說清楚；恢復連線後橫幅自己收起', async ({
    page,
    context,
    venue,
    network,
  }) => {
    await page.clock.install({ time: new Date('2026-12-04T14:20:00+08:00') });
    await venue.goto(XITUN_FAIR.id);
    await expect(venue.actionBar).toBeVisible();
    await expect(network.root).toHaveCount(0);

    await context.setOffline(true);
    await expect(network.root).toContainText('目前離線，顯示上次儲存的資料（更新於 今天 14:20）');
    // live region 一直都在（橫幅出現之前就在），讀螢幕軟體才唸得到新出現的橫幅
    await expect(network.root.locator('xpath=..')).toHaveAttribute('aria-live', 'polite');
    // 「重試」至少 44pt（HIG）；橫幅不會讓 320 寬的畫面左右捲動
    expect((await network.retry.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    const overflow = await findHorizontalOverflow(page);
    expect(overflow.offenders).toEqual([]);
    expect(overflow.documentScrollWidth).toBeLessThanOrEqual(overflow.viewportWidth);

    await network.retry.tap();
    await expect(network.root).toContainText('還是沒有連上網路');
    // 重新整理失敗不會把整頁換成錯誤畫面：資料與底部行動列都還在
    await expect(page.getByRole('heading', { name: XITUN_FAIR.name, exact: true })).toBeVisible();
    await expect(venue.actionBar).toBeVisible();
    await expect(page.getByText('資料載入失敗', { exact: true })).toHaveCount(0);

    await context.setOffline(false);
    await expect(network.root).toHaveCount(0);
    await expect(page.getByRole('heading', { name: XITUN_FAIR.name, exact: true })).toBeVisible();
  });

  test('沒打開過的場地：離線時說「目前離線」，不一直轉圈、也不放按了沒反應的按鈕；恢復連線後自動載入', async ({
    page,
    context,
    district,
    venue,
    network,
  }) => {
    await district.goto(EAST_DISTRICT.code);
    // 先在有網路時打開一次場地頁（網頁預覽要先下載場地頁的程式），再回到清單
    await district.venueCard(EAST_MARKET.name).tap();
    await expect(venue.actionBar).toBeVisible();
    await page.goBack();
    await expect(district.venueCard(EAST_FARMERS.name)).toBeVisible();

    await context.setOffline(true);
    await district.venueCard(EAST_FARMERS.name).tap();
    await expect(page.getByText('目前離線', { exact: true })).toBeVisible();
    await expect(page.getByText('這裡還沒有存過資料，連上網路後會自動載入。', { exact: true })).toBeVisible();
    await expect(network.root).toContainText('目前離線，連上網路後會自動更新');
    // 全頁不放「重新載入」：離線時按了只會立刻失敗；要重試用橫幅的（會說「還是沒有連上網路」）
    await expect(page.getByRole('button', { name: '重新載入', exact: true })).toHaveCount(0);
    await expect(page.getByText('請檢查網路連線後再試一次。', { exact: true })).toHaveCount(0);

    await context.setOffline(false);
    await expect(page.getByRole('heading', { name: EAST_FARMERS.name, exact: true })).toBeVisible();
    await expect(venue.actionBar).toBeVisible();
    await expect(network.root).toHaveCount(0);
  });

  test('鄉鎮市區清單：離線時按重試，清單與分類磚的數字照常顯示，不被錯誤畫面蓋掉', async ({
    page,
    context,
    district,
    network,
  }) => {
    await page.clock.install({ time: new Date('2026-12-04T09:05:00+08:00') });
    await district.goto(EAST_DISTRICT.code);
    await expect(district.venueCard(EAST_MARKET.name)).toBeVisible();
    const morningTile = await district.sessionTile('早市').getAttribute('aria-label');
    expect(morningTile).toMatch(/^早市，\d+ 個場地$/);

    await context.setOffline(true);
    await expect(network.root).toContainText('目前離線，顯示上次儲存的資料（更新於 今天 09:05）');
    await network.retry.tap();
    await expect(network.root).toContainText('還是沒有連上網路');
    await expect(district.venueCard(EAST_MARKET.name)).toBeVisible();
    await expect(district.venueCard(EAST_FARMERS.name)).toBeVisible();
    await expect(page.getByText('目前離線', { exact: true })).toHaveCount(0);
    // 重新整理失敗時件數還在（ADR-0016 先看資料）：磚不能突然變成「場地數未取得」
    await expect(district.sessionTile('早市')).toHaveAccessibleName(morningTile ?? '');
    await expect(page.getByText('場地數未取得', { exact: true })).toHaveCount(0);

    await context.setOffline(false);
    await expect(network.root).toHaveCount(0);
    await expect(district.venueCard(EAST_MARKET.name)).toBeVisible();
  });

  test('縣市頁：離線時按重試，區清單的件數與收合照常（不會突然全部展開、件數消失）', async ({
    page,
    context,
    county,
    network,
  }) => {
    await page.clock.install({ time: new Date('2026-12-04T09:05:00+08:00') });
    await county.goto(DEMO_COUNTY.code);
    await expect(county.emptyDistrictsToggle).toHaveAttribute('aria-expanded', 'false');
    const before = await county.districtRowEntries();
    expect(before.length).toBeGreaterThan(0);
    const nightTile = await county.sessionTileCount('夜市');

    await context.setOffline(true);
    await expect(network.root).toContainText('目前離線，顯示上次儲存的資料（更新於 今天 09:05）');
    await network.retry.tap();
    await expect(network.root).toContainText('還是沒有連上網路');
    // 件數查詢失敗了但手上有資料：清單、收合列、分類磚都跟離線前一樣
    await expect(county.emptyDistrictsToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(county.districtRows).toHaveCount(before.length);
    expect(await county.districtRowEntries()).toEqual(before);
    expect(await county.sessionTileCount('夜市')).toBe(nightTile);

    await context.setOffline(false);
    await expect(network.root).toHaveCount(0);
    expect(await county.districtRowEntries()).toEqual(before);
  });

  test('搜尋：離線時縣市與鄉鎮市區照常可搜，「場地」說明要連上網路；恢復連線後自動出現場地', async ({
    page,
    context,
    search,
    network,
  }) => {
    await search.goto();
    await context.setOffline(true);
    await expect(network.root).toContainText('目前離線，連上網路後會自動更新');

    await search.searchFor('東區');
    // 鄉鎮市區列的名稱＝「區名 縣市」（ListRow 把標題與副標題念在一起）
    await expect(page.getByRole('button', { name: /^東區 臺中市/ })).toBeVisible();
    const offlineNote = page.getByText('目前離線，場地要連上網路才能搜尋', { exact: true });
    await expect(offlineNote).toBeVisible();
    // 不知道有沒有場地時不說「找不到」
    await expect(page.getByText(/^找不到「/)).toHaveCount(0);
    await expect(page.getByText('沒有符合的場地。', { exact: true })).toHaveCount(0);

    await context.setOffline(false);
    await expect(page.getByRole('button', { name: new RegExp(`^${escapeRegExp(EAST_MARKET.name)}`) })).toBeVisible();
    await expect(offlineNote).toHaveCount(0);
    await expect(network.root).toHaveCount(0);
  });

  test('搜尋：離線時本機也找不到的字，不說「找不到」（不知道有沒有場地）；連上網路查過才說', async ({
    context,
    search,
    network,
  }) => {
    await search.goto();
    await context.setOffline(true);
    await expect(network.root).toContainText('目前離線，連上網路後會自動更新');

    await search.searchFor('沒有這個地方');
    await expect(search.page.getByText('目前離線，場地要連上網路才能搜尋', { exact: true })).toBeVisible();
    await expect(search.emptyTitle('沒有這個地方')).toHaveCount(0);

    await context.setOffline(false);
    await expect(search.emptyTitle('沒有這個地方')).toBeVisible();
    await expect(search.emptyHint).toBeVisible();
  });

  test('找攤位（自己放橫幅的分頁）：橫幅在標題上方、結果照常顯示；「我的」這種不用網路的頁只說目前離線', async ({
    page,
    context,
    find,
    network,
  }) => {
    await page.clock.install({ time: new Date('2026-12-04T20:45:00+08:00') });
    await find.goto();
    // 先在有網路時點開「我的」一次（網頁預覽要先下載這一頁的程式），再回到找攤位
    await tab(page, '我的').tap();
    await expect(page.getByRole('heading', { name: '我的', exact: true })).toBeVisible();
    await tab(page, '找攤位').tap();
    await expect(find.status).toBeVisible();

    await context.setOffline(true);
    await expect(network.root).toContainText('目前離線，顯示上次儲存的資料（更新於 今天 20:45）');
    await expect(find.status).toBeVisible();
    const banner = await network.root.boundingBox();
    const title = await find.title.boundingBox();
    expect(banner && title && banner.y + banner.height <= title.y + 1).toBe(true);

    await tab(page, '我的').tap();
    await expect(page.getByRole('heading', { name: '我的', exact: true })).toBeVisible();
    await expect(network.root).toHaveText(/^目前離線，連上網路後會自動更新/);

    await context.setOffline(false);
    await expect(network.root).toHaveCount(0);
    await tab(page, '找攤位').tap();
    await expect(network.root).toHaveCount(0);
    await expect(find.status).toBeVisible();
  });
});
