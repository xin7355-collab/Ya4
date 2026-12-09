/**
 * 每個控制項都有名稱（DESIGN §8「讀屏」、APP_SPEC §3「VoiceOver 標籤完整」）：
 * 網頁版用 Playwright 的無障礙樹當代理——沒有名稱的按鈕，VoiceOver 只會念「按鈕」，不知道按了會做什麼。
 * - 主要頁面（support/routes.ts 的 11 頁）載入完成時
 * - 打開之後才出現的東西：場地頁的可信度說明與合法性說明、找攤位的篩選選單、首頁地圖的縣市資訊卡、搜尋結果、
 *   「我的」的清除確認
 * - 對照組：檢查器抓得到沒有名稱的按鈕
 * 規則與例外見 support/a11yNames.ts；iPhone 實機（VoiceOver 實際念法、焦點順序）見 ROADMAP「iOS 實機驗收」。
 */
import type { Page } from '@playwright/test';

import { expect, test } from './fixtures';
import { findUnnamedControls } from './support/a11yNames';
import { EAST_MARKET, DEMO_COUNTY } from './support/demo';
import { MAIN_ROUTES } from './support/routes';

test.describe('主要頁面：每個控制項都有名稱', () => {
  for (const route of MAIN_ROUTES) {
    test(route.path, async ({ page }) => {
      await page.goto(route.path);
      await expect(route.ready(page)).toBeVisible();
      expect(await findUnnamedControls(page)).toEqual([]);
    });
  }
});

test.describe('打開之後才出現的東西也都有名稱', () => {
  test('場地頁：可信度說明、合法性說明', async ({ page, venue }) => {
    await venue.goto(EAST_MARKET.id);
    await venue.credibilityButton.tap();
    await expect(venue.credibilitySheet).toBeVisible();
    expect(await findUnnamedControls(page)).toEqual([]);
    await venue.credibilitySheet.getByRole('button', { name: '知道了', exact: true }).tap();
    await expect(venue.credibilitySheet).toBeHidden();

    await venue.legalButton.tap();
    await expect(venue.legalSheet).toBeVisible();
    expect(await findUnnamedControls(page)).toEqual([]);
  });

  test('找攤位：篩選選單', async ({ page, find }) => {
    await find.goto();
    await find.filterChip('星期').tap();
    await expect(find.optionRadio('週六')).toBeVisible();
    expect(await findUnnamedControls(page)).toEqual([]);
  });

  test('首頁地圖：點縣市後的資訊卡', async ({ page, home }) => {
    await home.goto();
    await home.marker(DEMO_COUNTY.name).tap();
    await expect(home.bottomCard).toBeVisible();
    expect(await findUnnamedControls(page)).toEqual([]);
  });

  test('搜尋：有結果時', async ({ page, search }) => {
    await search.goto();
    await search.searchFor('東區');
    await expect(search.venueResult(EAST_MARKET.name)).toBeVisible();
    expect(await findUnnamedControls(page)).toEqual([]);
  });

  test('我的：清除快取的確認', async ({ page, profile }) => {
    await profile.goto();
    await profile.clearCacheRow.tap();
    await expect(profile.confirmButton('清除快取')).toBeVisible();
    expect(await findUnnamedControls(page)).toEqual([]);
  });

  test('檢查器本身抓得到沒有名稱的按鈕（對照組，避免檢查形同虛設）', async ({ page }) => {
    await page.goto('/submit');
    await expect(MAIN_ROUTES.find((r) => r.path === '/submit')!.ready(page)).toBeVisible();
    await addProbe(page);
    const unnamed = await findUnnamedControls(page);
    // 空按鈕、只有圖示的按鈕、停用的空按鈕、空連結都抓得到；有名稱的探針不算
    expect(unnamed).toHaveLength(4);
    expect(unnamed.join('\n')).not.toContain('有名稱的探針');
  });
});

/** 在頁面最上面加幾個探針：三個沒有名稱的按鈕、一個空連結、一個有名稱的按鈕 */
async function addProbe(page: Page) {
  await page.evaluate(() => {
    const box = document.createElement('div');
    box.innerHTML = [
      '<div role="button" tabindex="0"></div>',
      '<div role="button" tabindex="0"><svg width="10" height="10" aria-hidden="true"></svg></div>',
      '<button disabled></button>',
      '<a href="/x"></a>',
      '<button>有名稱的探針</button>',
    ].join('');
    document.body.prepend(box);
  });
}
