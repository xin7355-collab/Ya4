/**
 * 在 iPhone 打開 App 的固定入口頁（public/open/index.html；ADR-0013 補充：固定連結）。
 * expo export 把 public/ 原樣複製到打包輸出，所以測試伺服器的 /open/ 就是 GitHub Pages 上的 /Ya4/open/。
 * 創辦人用 iPhone 的 Safari 打開、加到主畫面，以後每次從這裡進 App：
 * - 320／390 寬都不用左右捲；「打開最新版」在第一個畫面就看得到、不用往下滑。
 * - 三個按鈕至少 44pt 高、44pt 寬（HIG 點擊目標），連結是固定連結（頻道，不是單一更新）。
 * - 「Expo Go 更新後按這個」緊接在主按鈕後面：打不開、回到這一頁時不用找（ADR-0013 補充：Expo Go 換版）。
 * - 除了頁面本身不發任何請求：沒有 JavaScript、字型、圖片、統計。
 * - 淺色與深色（跟系統設定）都套對底色，所有文字對比度達 WCAG AA。
 * 連結的專案 ID、runtime、SDK、頻道和 app.json／package.json／推送腳本一致由 jest `src/constants/__tests__/openAppPage.test.ts` 檢查；
 * 這裡不點按鈕（exp:// 要 iPhone 上的 Expo Go 才打得開）。
 */
import type { Page } from '@playwright/test';

import { expect, test } from './fixtures';
import { findLowContrastText } from './support/color';
import { findHorizontalOverflow } from './support/layout';

const PROJECT = '19fc2993-a31c-4888-b96f-d936b9fb1092';
const BUTTONS = [
  { name: '打開最新版', runtime: '1.0.0', channel: 'preview' },
  { name: 'Expo Go 更新後按這個', runtime: '1.1.0', channel: 'preview' },
  { name: '打開示意資料版', runtime: '1.0.0', channel: 'preview-demo' },
] as const;

/** 打開入口頁，記下頁面發出的每一個請求（favicon 是瀏覽器自己要的，不算頁面載入的資源） */
async function openEntry(page: Page): Promise<string[]> {
  const requests: string[] = [];
  page.on('request', (r) => {
    if (!r.url().endsWith('/favicon.ico')) requests.push(r.url());
  });
  const res = await page.goto('/open/');
  expect(res?.status()).toBe(200);
  await expect(page.getByRole('heading', { level: 1, name: '打開攤販人生' })).toBeVisible();
  return requests;
}

test.describe('在 iPhone 打開 App 的入口頁（ADR-0013 補充：固定連結）', () => {
  test('按鈕是固定連結、夠大、第一個畫面就看得到；不給搜尋引擎收錄、只載入頁面本身、手機寬度不用左右捲', async ({ page }) => {
    const requests = await openEntry(page);
    await expect(page).toHaveTitle('打開攤販人生');
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
    // 順序：主按鈕 → 打不開時改按的那一顆 → 其他說明
    await expect(page.getByRole('heading', { level: 2 })).toHaveText(['Expo Go 更新後打不開？', '第一次使用', '看到的還是舊畫面？', '示意資料版（驗收畫面用）']);
    await expect(page.getByRole('link')).toHaveText(BUTTONS.map((b) => b.name));

    const viewport = page.viewportSize();
    expect(viewport).not.toBeNull();
    for (const { name, runtime, channel } of BUTTONS) {
      const link = page.getByRole('link', { name, exact: true });
      await expect(link).toHaveAttribute(
        'href',
        `exp://u.expo.dev/${PROJECT}?runtime-version=${runtime}&channel-name=${channel}`,
      );
      const box = await link.boundingBox();
      expect(box, `${name} 沒有畫出來`).not.toBeNull();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
    }
    // 主按鈕在第一個畫面裡（iPhone SE 的 568 高也是）：打開頁面就能按，不用先找
    const main = await page.getByRole('link', { name: '打開最新版', exact: true }).boundingBox();
    expect((main?.y ?? Infinity) + (main?.height ?? 0)).toBeLessThanOrEqual(viewport?.height ?? 0);

    // 頁面載入完、沒有任何後續請求
    await page.waitForLoadState('networkidle');
    expect(requests).toEqual([new URL('/open/', page.url()).href]);

    const overflow = await findHorizontalOverflow(page);
    expect(overflow.offenders).toEqual([]);
    expect(overflow.documentScrollWidth).toBeLessThanOrEqual(overflow.viewportWidth);
    // 內文至少 16px：iPhone 不會自動放大，字也不會小到要用手指放大才看得清楚
    expect(await page.evaluate(() => parseFloat(getComputedStyle(document.body).fontSize))).toBeGreaterThanOrEqual(16);
  });

  for (const scheme of ['light', 'dark'] as const) {
    test(`${scheme === 'light' ? '淺色' : '深色'}模式：底色跟著系統、所有文字（含按鈕）對比度達 WCAG AA`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await openEntry(page);
      const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      // 與 App 同一組色票（src/constants/theme.ts 的 background）
      expect(bg).toBe(scheme === 'light' ? 'rgb(245, 230, 200)' : 'rgb(15, 31, 27)');
      const report = await findLowContrastText(page);
      expect(report.checked).toBeGreaterThan(10);
      expect(report.offenders).toEqual([]);
    });
  }
});
