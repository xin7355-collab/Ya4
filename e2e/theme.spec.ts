/**
 * 深淺色：首頁在系統深色模式下正確切換配色，標題對比度達 WCAG AA（4.5:1）；
 * 主要頁面的每一段文字（含示意資料橫幅）在深淺色下都達 WCAG AA（ROADMAP「App 外殼收尾」：系統切暗色時全部頁面可讀）。
 */
import { expect, test } from './fixtures';
import { contrastRatio, findLowContrastText, readColors, relativeLuminance } from './support/color';
import { MAIN_ROUTES } from './support/routes';

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`${scheme === 'dark' ? '深色' : '淺色'}模式`, () => {
    test.use({ colorScheme: scheme });

    test('首頁正常渲染、背景配色正確、標題對比度足夠', async ({ home }, testInfo) => {
      await home.goto();
      await expect(home.taiwanMap).toBeVisible();
      await expect(home.searchEntry).toBeVisible();
      await expect(home.tabBar).toBeVisible();

      const { color, background } = await readColors(home.title);
      const bgLum = relativeLuminance(background);
      if (scheme === 'dark') expect(bgLum, `深色背景太亮：rgb(${background.join(',')})`).toBeLessThan(0.1);
      else expect(bgLum, `淺色背景太暗：rgb(${background.join(',')})`).toBeGreaterThan(0.5);
      expect(contrastRatio(color, background)).toBeGreaterThanOrEqual(4.5);

      await testInfo.attach(`home-${scheme}.png`, { body: await home.page.screenshot(), contentType: 'image/png' });
    });

    test('主要頁面的文字對比度都達 WCAG AA（一般 4.5:1、大字 3:1）', async ({ page }) => {
      for (const route of MAIN_ROUTES) {
        await page.goto(route.path);
        await expect(route.ready(page)).toBeVisible();
        const report = await findLowContrastText(page);
        // 一段字都沒檢查到代表頁面還沒畫出來（檢查形同虛設）
        expect(report.checked, `${route.path} 沒有檢查到任何文字`).toBeGreaterThan(0);
        expect(report.offenders, `${route.path} 對比度不足的文字`).toEqual([]);
      }
    });
  });
}

test('對比度檢查器本身會抓到看不清楚的字（對照組，避免檢查形同虛設）', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('img', { name: /^台灣縣市地圖/ })).toBeVisible();
  await page.evaluate(() => {
    const probe = document.createElement('div');
    probe.textContent = 'low-contrast-probe';
    probe.style.cssText = 'position:fixed;top:120px;left:8px;color:#777777;background:#666666;z-index:9;';
    document.body.appendChild(probe);
  });
  const report = await findLowContrastText(page);
  expect(report.offenders.some((o) => o.includes('low-contrast-probe'))).toBe(true);
});
