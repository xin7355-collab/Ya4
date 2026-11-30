/**
 * 深淺色：首頁在系統深色模式下正確切換配色，標題對比度達 WCAG AA（4.5:1）。
 */
import { expect, test } from './fixtures';
import { contrastRatio, readColors, relativeLuminance } from './support/color';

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
  });
}
