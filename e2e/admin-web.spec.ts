/**
 * 管理介面不放網頁版（ADR-0003 §2）：GitHub Pages 無法設定 CSP，一個 XSS 就能偷走管理員 session。
 * 網頁版的 StaffEntry／useUserRole／staff 路由都是「不顯示／導回首頁」的版本（*.tsx，iOS／Android 用 *.native.tsx）；
 * 這組測試防止日後有人把網頁版也接上管理員登入。
 */
import { expect, test } from './fixtures';

test.describe('網頁版沒有管理員登入（ADR-0003）', () => {
  test('「我的」最底部沒有「管理員登入」或「管理模式」', async ({ page }) => {
    await page.goto('/profile');
    // 等到最底部的版本列出現，代表整頁已經畫完，「沒有入口」才有意義
    await expect(page.getByText(/^攤販人生 .*（P1）$/)).toBeVisible();
    await expect(page.getByText('管理員登入', { exact: true })).toHaveCount(0);
    await expect(page.getByText('管理模式', { exact: true })).toHaveCount(0);
  });

  test('直接打開 /staff 會被導回首頁，不出現任何帳密欄位', async ({ page, home }) => {
    await page.goto('/staff');
    await expect(home.title).toBeVisible();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('textbox', { name: 'Email' })).toHaveCount(0);
    await expect(page.getByLabel('密碼')).toHaveCount(0);
  });

  test('直接打開 /new-venue（新增場地）會被導回首頁，不出現新增表單', async ({ page, home }) => {
    await page.goto('/new-venue');
    await expect(home.title).toBeVisible();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByText('場地名稱', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '建立場地' })).toHaveCount(0);
  });
});
