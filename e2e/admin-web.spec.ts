/**
 * 管理介面不放網頁版（ADR-0003 §2）：GitHub Pages 無法設定 CSP，一個 XSS 就能偷走管理員 session。
 * 網頁版的 StaffEntry／useUserRole／管理畫面都是「不顯示／導回首頁」的版本（*.tsx，iOS／Android 用 *.native.tsx；
 * 管理畫面在 src/features/admin/screens，路由檔只轉出）；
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

  // 場地清單、待更新清單、場地管理頁、新增／修改營業時段、新增／修改攤位費、新增／更新招商、確認資料仍正確、
  // 修改基本資料、別名與簡介、下架、刪除建錯的時段／方案／招商、新增休市、改位置、改行政區、CSV 匯入、CSV 匯出、
  // 一次發佈草稿（features/admin/screens）：
  // 網頁版一律導回首頁
  for (const path of [
    '/manage',
    // 管理首頁提醒的按鈕帶篩選參數打開清單（status、needs）
    '/manage?needs=location',
    '/manage?status=published',
    '/manage/stale',
    '/manage/import',
    '/manage/export',
    '/manage/publish',
    '/manage/8a6e0f6c-0000-4000-8000-000000000011',
    '/manage/8a6e0f6c-0000-4000-8000-000000000011/new-session',
    '/manage/8a6e0f6c-0000-4000-8000-000000000011/edit-session?sid=8a6e0f6c-0000-4000-8000-000000000021',
    '/manage/8a6e0f6c-0000-4000-8000-000000000011/new-fee',
    '/manage/8a6e0f6c-0000-4000-8000-000000000011/edit-fee?pid=8a6e0f6c-0000-4000-8000-000000000051',
    '/manage/8a6e0f6c-0000-4000-8000-000000000011/recruitment',
    '/manage/8a6e0f6c-0000-4000-8000-000000000011/recruitment?rid=8a6e0f6c-0000-4000-8000-000000000041',
    '/manage/8a6e0f6c-0000-4000-8000-000000000011/confirm',
    '/manage/8a6e0f6c-0000-4000-8000-000000000011/edit-venue',
    '/manage/8a6e0f6c-0000-4000-8000-000000000011/about',
    '/manage/8a6e0f6c-0000-4000-8000-000000000011/takedown',
    '/manage/8a6e0f6c-0000-4000-8000-000000000011/delete-fact?type=venue_session&fid=8a6e0f6c-0000-4000-8000-000000000021',
    '/manage/8a6e0f6c-0000-4000-8000-000000000011/new-closure',
    '/manage/8a6e0f6c-0000-4000-8000-000000000011/location',
    '/manage/8a6e0f6c-0000-4000-8000-000000000011/district',
  ]) {
    test(`直接打開 ${path} 會被導回首頁，不出現管理內容`, async ({ page, home }) => {
      await page.goto(path);
      await expect(home.title).toBeVisible();
      await expect(page).toHaveURL(/\/$/);
      await expect(page.getByText('場地清單', { exact: true })).toHaveCount(0);
      await expect(page.getByText('待更新清單', { exact: true })).toHaveCount(0);
      await expect(page.getByText(/要重新確認/)).toHaveCount(0);
      await expect(page.getByRole('button', { name: '新增時段' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: '新增營業時段' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: /修改／結束這個時段/ })).toHaveCount(0);
      await expect(page.getByRole('button', { name: '結束這個時段' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: '新增攤位費' })).toHaveCount(0);
      await expect(page.getByText('要付哪些錢', { exact: false })).toHaveCount(0);
      await expect(page.getByRole('button', { name: '新增招商資訊' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: '儲存更新' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: '儲存修改' })).toHaveCount(0);
      await expect(page.getByText('修改方式', { exact: true })).toHaveCount(0);
      await expect(page.getByText('招商狀態', { exact: true })).toHaveCount(0);
      await expect(page.getByRole('button', { name: /仍正確/ })).toHaveCount(0);
      await expect(page.getByRole('button', { name: '修改基本資料' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: '修改別名與簡介' })).toHaveCount(0);
      await expect(page.getByText('別名（一行一個）', { exact: true })).toHaveCount(0);
      await expect(page.getByRole('button', { name: '發佈這個場地' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: '改回草稿' })).toHaveCount(0);
      await expect(page.getByText('要做什麼', { exact: true })).toHaveCount(0);
      await expect(page.getByRole('button', { name: '刪除這個場地' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: /刪除（建錯了）/ })).toHaveCount(0);
      await expect(page.getByRole('button', { name: /^刪除這(個時段|個方案|筆招商)$/ })).toHaveCount(0);
      await expect(page.getByText('要刪除的是這一筆', { exact: true })).toHaveCount(0);
      await expect(page.getByRole('button', { name: '新增休市' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: /取消這段休市/ })).toHaveCount(0);
      await expect(page.getByText('休市第一天', { exact: true })).toHaveCount(0);
      await expect(page.getByRole('button', { name: '儲存新位置' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: '位置沒錯' })).toHaveCount(0);
      await expect(page.getByText('新的位置', { exact: false })).toHaveCount(0);
      await expect(page.getByRole('button', { name: /^改(行政區|回自動判定)$/ })).toHaveCount(0);
      await expect(page.getByText('要改成哪一區', { exact: false })).toHaveCount(0);
      await expect(page.getByRole('radio')).toHaveCount(0);
      await expect(page.getByText('社群專頁', { exact: true })).toHaveCount(0);
      await expect(page.getByRole('checkbox')).toHaveCount(0);
      await expect(page.getByText('CSV 檔怎麼準備', { exact: true })).toHaveCount(0);
      await expect(page.getByText('匯出前先看', { exact: true })).toHaveCount(0);
      await expect(page.getByRole('button', { name: /^匯出/ })).toHaveCount(0);
      await expect(page.getByText('一次發佈草稿', { exact: false })).toHaveCount(0);
      await expect(page.getByRole('button', { name: /^發佈.*場地$/ })).toHaveCount(0);
      await expect(page.getByRole('button', { name: /全選可以發佈的|勾選前 \d+ 個可以發佈的/ })).toHaveCount(0);
    });
  }
});
