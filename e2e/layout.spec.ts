/**
 * 版面：主要頁面在目前裝置寬度（含 320px 的 iPhone SE 專案）都不能左右溢出。
 * 每一頁也同時受 fixtures.ts 的 console 錯誤守門（任何 console.error／未攔截例外都會讓測試失敗）。
 */
import type { Locator, Page } from '@playwright/test';

import { expect, test } from './fixtures';
import { EAST_DISTRICT, EAST_MARKET, NON_PILOT, PILOT } from './support/demo';
import { findHorizontalOverflow } from './support/layout';

interface RouteCase {
  path: string;
  /** 這一頁「載入完成」的判斷：內容區的代表元素 */
  ready: (page: Page) => Locator;
}

const ROUTES: RouteCase[] = [
  { path: '/', ready: (p) => p.getByRole('img', { name: /^台灣縣市地圖/ }) },
  { path: '/explore', ready: (p) => p.getByText(/已顯示 \d+ 筆/) },
  { path: '/submit', ready: (p) => p.getByRole('heading', { name: '投稿流程', exact: true }) },
  { path: '/favorites', ready: (p) => p.getByText('還沒有收藏', { exact: true }) },
  { path: '/profile', ready: (p) => p.getByRole('heading', { name: '免責聲明', exact: true }) },
  { path: '/search', ready: (p) => p.getByRole('textbox', { name: '搜尋關鍵字' }) },
  { path: '/about', ready: (p) => p.getByRole('heading', { name: '行政區界圖資', exact: true }) },
  { path: `/county/${PILOT.code}`, ready: (p) => p.getByRole('button', { name: /^東區，\d+ 個場地$/ }) },
  { path: `/county/${NON_PILOT.code}`, ready: (p) => p.getByRole('heading', { name: `${NON_PILOT.name}資料建置中` }) },
  { path: `/district/${EAST_DISTRICT.code}`, ready: (p) => p.getByRole('button', { name: /^【示意】東區公有零售市場，/ }) },
  { path: `/venue/${EAST_MARKET.id}`, ready: (p) => p.getByText('每營業日固定成本估算').first() },
];

test.describe('版面不左右溢出', () => {
  for (const route of ROUTES) {
    test(`${route.path}`, async ({ page }) => {
      await page.goto(route.path);
      await expect(route.ready(page)).toBeVisible();
      const report = await findHorizontalOverflow(page);
      expect(report.documentScrollWidth, '整頁寬度超過視窗').toBeLessThanOrEqual(report.viewportWidth);
      expect(report.offenders, `超出 ${report.viewportWidth}px 視窗的元素`).toEqual([]);
    });
  }

  test('檢查器本身會抓到溢出（對照組，避免檢查形同虛設）', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('img', { name: /^台灣縣市地圖/ })).toBeVisible();
    await page.evaluate(() => {
      const probe = document.createElement('div');
      probe.textContent = 'overflow-probe';
      probe.style.cssText = 'position:absolute;top:0;left:0;width:150vw;height:10px;';
      document.body.appendChild(probe);
    });
    const report = await findHorizontalOverflow(page);
    expect(report.offenders.some((o) => o.includes('overflow-probe'))).toBe(true);
  });
});
