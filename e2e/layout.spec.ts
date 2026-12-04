/**
 * 版面：主要頁面在目前裝置寬度（含 320px 的 iPhone SE 專案）都不能左右溢出。
 * 每一頁也同時受 fixtures.ts 的 console 錯誤守門（任何 console.error／未攔截例外都會讓測試失敗）。
 */
import { expect, test } from './fixtures';
import { findHorizontalOverflow } from './support/layout';
import { MAIN_ROUTES } from './support/routes';

test.describe('版面不左右溢出', () => {
  for (const route of MAIN_ROUTES) {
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
