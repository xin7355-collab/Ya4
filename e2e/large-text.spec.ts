/**
 * 大字體（DESIGN §3.1「動態字級」、§8「最大字級下不截斷金額、可信度、場地名」）：
 * 網頁版模擬 iPhone「更大的文字」（support/fontScale.ts：每段字的字級與行高乘上倍率），主要頁面在 390 與 320 寬：
 * - 最大的一般字級（1.353 倍）與最大的輔助字級（3.571 倍）：沒有任何字被截成「…」、版面不左右溢出
 *   （放大上限照 iOS：分頁標籤、清單／地圖切換最多 1.5 倍；頁首標題在 iOS 是系統導覽列，不算）
 * - 對照組：檢查器抓得到被截斷的字（單行與多行）
 * 程式裡哪裡可以設上限或限制行數由 jest `fontScaling.test.ts` 擋；iPhone 實機（真的系統字級、分頁列加高）見 ROADMAP「iOS 實機驗收」。
 */
import { expect, test } from './fixtures';
import { emulateFontScale, findTruncatedText, LARGEST_ACCESSIBILITY_SCALE, LARGEST_STANDARD_SCALE } from './support/fontScale';
import { findHorizontalOverflow } from './support/layout';
import { MAIN_ROUTES } from './support/routes';

const SCALES = [
  { name: '最大的一般字級', scale: LARGEST_STANDARD_SCALE },
  { name: '最大的輔助字級（AX5）', scale: LARGEST_ACCESSIBILITY_SCALE },
];

test.describe('大字體不截斷、不左右溢出（DESIGN §3.1）', () => {
  for (const route of MAIN_ROUTES) {
    test(route.path, async ({ page }) => {
      for (const { name, scale } of SCALES) {
        await test.step(`${name}（${scale} 倍）`, async () => {
          await page.goto(route.path);
          await expect(route.ready(page)).toBeVisible();
          await emulateFontScale(page, scale);
          expect(await findTruncatedText(page), `${name}下被截成「…」的字`).toEqual([]);
          const report = await findHorizontalOverflow(page);
          expect(report.documentScrollWidth, `${name}下整頁寬度超過視窗`).toBeLessThanOrEqual(report.viewportWidth);
          expect(report.offenders, `${name}下超出 ${report.viewportWidth}px 視窗的元素`).toEqual([]);
        });
      }
    });
  }

  test('檢查器本身抓得到被截斷的字（對照組，避免檢查形同虛設）', async ({ page }) => {
    await page.goto('/submit');
    await expect(MAIN_ROUTES.find((r) => r.path === '/submit')!.ready(page)).toBeVisible();
    await page.evaluate(() => {
      const one = document.createElement('div');
      one.textContent = '單行截斷探針：這一段字很長很長很長很長很長很長很長很長';
      one.style.cssText = 'width:80px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
      const multi = document.createElement('div');
      multi.textContent = '多行截斷探針：這一段字很長很長很長很長很長很長很長很長很長很長很長很長很長很長很長很長';
      multi.style.cssText = 'width:80px;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;';
      const fits = document.createElement('div');
      fits.textContent = '放得下';
      fits.style.cssText = 'width:200px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
      document.body.prepend(one, multi, fits);
    });
    const cut = await findTruncatedText(page);
    expect(cut.some((t) => t.includes('單行截斷探針'))).toBe(true);
    expect(cut.some((t) => t.includes('多行截斷探針'))).toBe(true);
    expect(cut.some((t) => t.includes('放得下'))).toBe(false);
  });
});
