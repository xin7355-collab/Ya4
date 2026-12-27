/**
 * 換條件、換分類以後，清單停在哪裡（src/constants/list.ts）。
 *
 * 修好之前（2026-12-26）：清單元件預設會「維持目前看到的那一張」，那一張在新清單排中間，畫面就跟著跳到中間：
 * - 找攤位按「只看招商中」：最前面、快截止的幾張被捲到上面看不到；關掉以後停在清單中段。
 * - 鄉鎮市區頁按分類磚再取消：往下跳，分類磚都看不到了（正式資料實測往下跳 2,120 像素）。
 */
import type { Page } from '@playwright/test';

import { expect, test } from './fixtures';
import { DEMO_COUNTY, EAST_DISTRICT, EAST_FARMERS, EAST_MARKET, XITUN_FAIR } from './support/demo';

/** 在清單上往下捲到接近底部 */
async function scrollListDown(page: Page) {
  const { width, height } = page.viewportSize()!;
  await page.mouse.move(width / 2, height / 2);
  for (let i = 0; i < 6; i++) {
    await page.mouse.wheel(0, 400);
    await page.waitForTimeout(60);
  }
}

test.describe('換條件以後清單停在哪裡', () => {
  test('找攤位：換條件就回到最上面；捲下去以後再換也一樣', async ({ page, find }) => {
    await page.clock.install({ time: new Date('2026-12-04T12:00:00+08:00') });
    await find.goto();
    const recruitingOff = page.getByRole('button', { name: '只看招商中，不限', exact: true });
    const recruitingOn = page.getByRole('button', { name: '只看招商中，開啟，已選取', exact: true });

    await recruitingOff.tap();
    await find.waitForSettled();
    await expect(find.status).toBeInViewport();
    await expect(find.venueCard(XITUN_FAIR.name)).toBeInViewport();

    await recruitingOn.tap();
    await expect(find.status).toContainText('能報名、有攤位費的優先');
    await find.waitForSettled();
    await expect(find.status).toBeInViewport();

    await scrollListDown(page);
    await expect(find.status).not.toBeInViewport();
    await recruitingOff.tap();
    await expect(find.status).toContainText('快截止的排前面');
    await find.waitForSettled();
    await expect(find.status).toBeInViewport();
    await expect(find.venueCard(XITUN_FAIR.name)).toBeInViewport();

    await scrollListDown(page);
    await find.chooseCounty(DEMO_COUNTY.name);
    await expect(find.status).toBeInViewport();
  });

  test('鄉鎮市區頁：按分類磚再取消，分類磚留在原地、清單變回來', async ({ page, district }) => {
    await district.goto(EAST_DISTRICT.code);
    await expect(district.venueCards).toHaveCount(2);
    const tile = district.sessionTile('其他');
    const before = await tile.boundingBox();

    await district.filterBySession('其他');
    await expect(district.venueCards).toHaveCount(1);
    await expect(district.venueCard(EAST_FARMERS.name)).toBeVisible();
    await tile.tap();
    await expect(district.venueCard(EAST_MARKET.name)).toBeVisible();
    await expect(district.venueCards).toHaveCount(2);
    await page.waitForTimeout(400); // 晚一兩格才捲的也要看到
    expect((await tile.boundingBox())?.y).toBe(before?.y);
  });
});
