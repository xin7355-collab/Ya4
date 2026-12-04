/**
 * 隱私權政策頁（public/privacy/index.html；APP_SPEC §4.9「政策連結」、§6.4；App Store 5.1.1(i)）。
 * expo export 把 public/ 原樣複製到打包輸出，所以測試伺服器的 /privacy/ 就是 GitHub Pages 上的 /Ya4/privacy/
 * （測試伺服器沒有 /Ya4 子路徑）。App 內的入口開對網址見 about.spec.ts。
 * - 320／390 寬都不用左右捲；標題與十段都在；noindex；「草稿」與「待補」看得到（還沒定案的不能藏起來）。
 * - 除了頁面本身不發任何請求：沒有 JavaScript、字型、圖片、統計——看政策不會讓任何第三方知道。
 * - 淺色與深色（跟系統設定）都套對底色，所有文字對比度達 WCAG AA。
 * 頁面寫的事實與程式一致（保留天數、編號輪替、位置精度、按鈕名稱）由 jest `src/constants/__tests__/privacyPolicy.test.ts` 檢查。
 */
import type { Page } from '@playwright/test';

import { expect, test } from './fixtures';
import { findLowContrastText } from './support/color';
import { findHorizontalOverflow } from './support/layout';

const SECTIONS = [
  '一、適用範圍與我們是誰',
  '二、重點摘要',
  '三、我們蒐集的資料與用途',
  '四、存放地點與保存期限',
  '五、我們會把資料提供給誰',
  '六、場地資訊裡的聯絡方式',
  '七、你的權利',
  '八、資料安全',
  '九、政策修改',
  '十、聯絡我們',
] as const;

/** 打開政策頁，記下頁面發出的每一個請求（favicon 是瀏覽器自己要的，不算頁面載入的資源） */
async function openPolicy(page: Page): Promise<string[]> {
  const requests: string[] = [];
  page.on('request', (r) => {
    if (!r.url().endsWith('/favicon.ico')) requests.push(r.url());
  });
  const res = await page.goto('/privacy/');
  expect(res?.status()).toBe(200);
  await expect(page.getByRole('heading', { level: 1, name: '攤販人生 隱私權政策' })).toBeVisible();
  return requests;
}

test.describe('隱私權政策頁（APP_SPEC §4.9）', () => {
  test('十段都在、不給搜尋引擎收錄、草稿與待補看得到、只載入頁面本身、手機寬度不用左右捲', async ({ page }) => {
    const requests = await openPolicy(page);
    await expect(page).toHaveTitle('隱私權政策｜攤販人生');
    for (const name of SECTIONS) await expect(page.getByRole('heading', { level: 2, name, exact: true })).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');

    await expect(page.getByRole('note')).toContainText('草稿：本頁內容尚未經律師確認');
    await expect(page.getByText('待補：營運者名稱', { exact: true })).toBeVisible();
    await expect(page.getByText('待補：聯絡 Email', { exact: true }).first()).toBeVisible();

    // 頁面載入完、沒有任何後續請求
    await page.waitForLoadState('networkidle');
    expect(requests).toEqual([new URL('/privacy/', page.url()).href]);

    const overflow = await findHorizontalOverflow(page);
    expect(overflow.offenders).toEqual([]);
    expect(overflow.documentScrollWidth).toBeLessThanOrEqual(overflow.viewportWidth);
    // 內文至少 16px：iPhone 不會自動放大，字也不會小到要用手指放大才看得清楚
    expect(await page.evaluate(() => parseFloat(getComputedStyle(document.body).fontSize))).toBeGreaterThanOrEqual(16);
  });

  for (const scheme of ['light', 'dark'] as const) {
    test(`${scheme === 'light' ? '淺色' : '深色'}模式：底色跟著系統、所有文字對比度達 WCAG AA`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await openPolicy(page);
      const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      // 與 App 同一組色票（src/constants/theme.ts 的 background）
      expect(bg).toBe(scheme === 'light' ? 'rgb(245, 230, 200)' : 'rgb(15, 31, 27)');
      const report = await findLowContrastText(page);
      expect(report.checked).toBeGreaterThan(50);
      expect(report.offenders).toEqual([]);
    });
  }
});
