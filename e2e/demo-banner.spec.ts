/**
 * 示意資料橫幅（APP_SPEC §3.4「Mock 模式頂端常駐『目前顯示示意資料』」、DESIGN §5.8）。
 * E2E 一律用示意資料打包，所以每一頁都要有；正式資料（iPhone 的 Expo Go）不顯示，這裡測不到（見 docs/DESIGN.md §5.8）。
 *
 * 修好之前的樣子：只有首頁與找攤位的標題旁有小徽章，從分享連結直接打開場地頁、鄉鎮市區頁時看不出整個 App 都是示意資料；
 * 找攤位與場地頁另外各有一段示意說明，加上橫幅後同一件事一頁說了好幾次。
 */
import type { Locator, Page } from '@playwright/test';

import { expect, test } from './fixtures';
import { DEMO_MODE_BANNER_TEXT } from './pages/DemoBanner';
import { contrastRatio, readColors } from './support/color';
import { EAST_DISTRICT, EAST_MARKET, XITUN_FAIR } from './support/demo';
import { findHorizontalOverflow } from './support/layout';

/** 找攤位與場地頁原本的示意說明（src/constants/attribution.ts 的 DEMO_NOTICE） */
const DEMO_NOTICE = '目前顯示的是「示意資料」，僅供介面展示，並非真實場地資訊。';

// exact：「地圖」也會比對到首頁的「地圖模式」切換鈕
const tab = (page: Page, name: '地圖' | '找攤位' | '投稿' | '收藏' | '我的') =>
  page.getByRole('tab', { name, exact: true });

/** 橫幅只有一條、文字正確，而且在這一頁的標題上方 */
async function expectBannerAbove(banner: Locator, heading: Locator) {
  await expect(banner).toHaveCount(1);
  await expect(banner).toHaveText(DEMO_MODE_BANNER_TEXT);
  await expect(heading).toBeVisible();
  const b = await banner.boundingBox();
  const h = await heading.boundingBox();
  expect(b && h && b.y + b.height <= h.y + 1, '示意資料橫幅要在標題上方').toBe(true);
}

test.describe('示意資料橫幅', () => {
  test('分頁、堆疊頁、搜尋：每一頁最上方都有一條；分頁沒有導覽列，橫幅就貼著畫面頂端', async ({
    page,
    home,
    find,
    favorites,
    district,
    venue,
    search,
    demoBanner,
  }) => {
    await home.goto();
    await expectBannerAbove(demoBanner.root, home.title);
    expect((await demoBanner.root.boundingBox())?.y).toBeLessThanOrEqual(1);
    // 清單模式整頁換成清單（HomeVenueList 自己包 Screen），橫幅照樣在
    await home.listModeTab.tap();
    await expectBannerAbove(demoBanner.root, home.title);

    await tab(page, '找攤位').tap();
    await expectBannerAbove(demoBanner.root, find.title);
    expect((await demoBanner.root.boundingBox())?.y).toBeLessThanOrEqual(1);
    await tab(page, '投稿').tap();
    await expectBannerAbove(demoBanner.root, page.getByRole('heading', { name: '投稿', exact: true }));
    await tab(page, '收藏').tap();
    await expectBannerAbove(demoBanner.root, favorites.title);
    await tab(page, '我的').tap();
    await expectBannerAbove(demoBanner.root, page.getByRole('heading', { name: '我的', exact: true }));
    // 5 個分頁都切換得過去（ROADMAP「App 外殼收尾」驗收），切回地圖時橫幅照樣在
    await tab(page, '地圖').tap();
    await expectBannerAbove(demoBanner.root, home.title);
    // 切回第一個分頁，網頁版是呼叫瀏覽器的「上一頁」（非同步）：網址變回首頁才算做完。沒等就整頁打開別的網址，
    // 還沒做完的「上一頁」會把頁面帶回首頁（CI 偶爾第一次失敗、重跑才過；本機抓準時機重現過）
    await expect(page).toHaveURL('/');

    // 從分享連結直接打開的堆疊頁：橫幅在導覽列下面、內容上面
    await district.goto(EAST_DISTRICT.code);
    await expectBannerAbove(demoBanner.root, district.heading(EAST_DISTRICT.name));
    await venue.goto(XITUN_FAIR.id);
    await expectBannerAbove(demoBanner.root, venue.heading(XITUN_FAIR.name));
    await search.goto();
    await expectBannerAbove(demoBanner.root, search.input);
  });

  test('同一件事一頁只說一次：拿掉重複的「示意資料」徽章與示意說明，個別場地的「示意」徽章照舊', async ({
    page,
    home,
    find,
    venue,
    demoBanner,
  }) => {
    await home.goto();
    await expect(demoBanner.root).toBeVisible();
    await expect(page.getByText('示意資料', { exact: true })).toHaveCount(0);

    await find.goto();
    await expect(find.venueCards().first()).toBeVisible();
    await expect(page.getByText(DEMO_NOTICE, { exact: true })).toHaveCount(0);
    // 卡片上的「示意」徽章（DESIGN §5.8：名稱可能被截斷，徽章仍要顯示）
    await expect(find.venueCards().first().getByText('示意', { exact: true })).toBeVisible();

    await venue.goto(EAST_MARKET.id);
    await expect(venue.heading(EAST_MARKET.name)).toBeVisible();
    await expect(page.getByText(DEMO_NOTICE, { exact: true })).toHaveCount(0);
    await expect(page.getByText('示意', { exact: true }).first()).toBeVisible();
  });

  test('離線時示意橫幅留在最上面不動，網路橫幅出現在它下面', async ({ context, venue, network, demoBanner }) => {
    await venue.goto(XITUN_FAIR.id);
    await expect(venue.actionBar).toBeVisible();
    const before = await demoBanner.root.boundingBox();

    await context.setOffline(true);
    await expect(network.root).toBeVisible();
    const after = await demoBanner.root.boundingBox();
    const net = await network.root.boundingBox();
    expect(after?.y).toBe(before?.y);
    expect(after && net && net.y >= after.y + after.height - 1, '網路橫幅要在示意資料橫幅下面').toBe(true);

    await context.setOffline(false);
    await expect(network.root).toHaveCount(0);
    expect((await demoBanner.root.boundingBox())?.y).toBe(before?.y);
  });

  test('一行放得下（320 寬也是）、不讓畫面左右捲動', async ({ page, home, demoBanner }) => {
    await home.goto();
    const box = await demoBanner.root.boundingBox();
    // captionStrong 行高 19 + 上下各 4：一行約 27；兩行會超過 40
    expect(box?.height ?? 0).toBeGreaterThan(0);
    expect(box?.height ?? 99).toBeLessThanOrEqual(40);
    const overflow = await findHorizontalOverflow(page);
    expect(overflow.offenders).toEqual([]);
    expect(overflow.documentScrollWidth).toBeLessThanOrEqual(overflow.viewportWidth);
  });

  for (const scheme of ['light', 'dark'] as const) {
    test.describe(`${scheme === 'dark' ? '深色' : '淺色'}模式`, () => {
      test.use({ colorScheme: scheme });

      test('文字對比度達 WCAG AA（4.5:1）', async ({ home, demoBanner }) => {
        await home.goto();
        const { color, background } = await readColors(demoBanner.root.getByText(DEMO_MODE_BANNER_TEXT));
        expect(contrastRatio(color, background)).toBeGreaterThanOrEqual(4.5);
      });
    });
  }
});
