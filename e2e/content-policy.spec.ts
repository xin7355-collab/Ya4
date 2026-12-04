/**
 * 內容政策頁（public/content-policy/index.html；APP_SPEC §4.8.1、§4.9「政策連結」、§6）。
 * 與隱私權政策頁同一套檢查（privacy-policy.spec.ts）：測試伺服器的 /content-policy/ 就是 GitHub Pages 上的
 * /Ya4/content-policy/（測試伺服器沒有 /Ya4 子路徑）。App 內的入口開對網址見 about.spec.ts 與 submit-guide.spec.ts。
 * - 320／390 寬都不用左右捲；標題與十一段都在；noindex；「草稿」與「待補」看得到（還沒定案的不能藏起來）。
 * - 除了頁面本身不發任何請求：沒有 JavaScript、字型、圖片、統計——看政策不會讓任何第三方知道。
 * - 唯一的連結是隱私權政策，網址＝App 用的 PRIVACY_POLICY_URL（不點：測試不連外部網站）。
 * - 淺色與深色（跟系統設定）都套對底色，所有文字對比度達 WCAG AA。
 * 頁面寫的事實與程式一致（合法性類別、可信度與過時天數、固定提醒、不收什麼、排序）由 jest
 * `src/constants/__tests__/contentPolicy.test.ts` 檢查。
 */
import type { Page } from '@playwright/test';

import { PRIVACY_POLICY_URL } from '../src/constants/policies';
import { expect, test } from './fixtures';
import { findLowContrastText } from './support/color';
import { findHorizontalOverflow } from './support/layout';

const SECTIONS = [
  '一、這份政策在說什麼',
  '二、重點摘要',
  '三、我們收錄哪些地點',
  '四、資料從哪裡來',
  '五、可信度標籤與多久算過時',
  '六、攤位費與招商資訊',
  '七、我們不收錄、不刊登的內容',
  '八、聯絡方式與照片',
  '九、排序與贊助',
  '十、資料有錯、著作權與下架',
  '十一、政策修改',
] as const;

/** 打開內容政策頁，記下頁面發出的每一個請求（favicon 是瀏覽器自己要的，不算頁面載入的資源） */
async function openPolicy(page: Page): Promise<string[]> {
  const requests: string[] = [];
  page.on('request', (r) => {
    if (!r.url().endsWith('/favicon.ico')) requests.push(r.url());
  });
  const res = await page.goto('/content-policy/');
  expect(res?.status()).toBe(200);
  await expect(page.getByRole('heading', { level: 1, name: '攤販人生 內容政策' })).toBeVisible();
  return requests;
}

test.describe('內容政策頁（APP_SPEC §4.9、§6）', () => {
  test('十一段都在、不給搜尋引擎收錄、草稿與待補看得到、只載入頁面本身、手機寬度不用左右捲', async ({ page }) => {
    const requests = await openPolicy(page);
    await expect(page).toHaveTitle('內容政策｜攤販人生');
    for (const name of SECTIONS) await expect(page.getByRole('heading', { level: 2, name, exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { level: 2 })).toHaveCount(SECTIONS.length);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');

    await expect(page.getByRole('note')).toContainText('草稿：本頁內容尚未經律師確認');
    await expect(page.getByText('待補：營運者名稱', { exact: true })).toBeVisible();
    await expect(page.getByText('待補：聯絡 Email', { exact: true }).first()).toBeVisible();

    // 唯一的連結：隱私權政策，網址和 App 開的一樣
    const links = page.getByRole('link');
    await expect(links).toHaveCount(1);
    await expect(page.getByRole('link', { name: '隱私權政策', exact: true })).toHaveAttribute('href', PRIVACY_POLICY_URL);

    // 頁面載入完、沒有任何後續請求
    await page.waitForLoadState('networkidle');
    expect(requests).toEqual([new URL('/content-policy/', page.url()).href]);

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
