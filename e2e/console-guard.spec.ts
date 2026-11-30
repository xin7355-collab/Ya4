/**
 * 對照組：確認 fixtures.ts 的 console 錯誤守門真的有效（避免有人拿掉 auto: true 後所有測試照樣綠燈）。
 * 這個測試「預期會失敗」——守門在測試結束時發現 console.error 而判定失敗，Playwright 才會把它算成通過；
 * 如果守門失效、測試意外成功，Playwright 會把它標成失敗。
 */
import { expect, test } from './fixtures';

test('守門對照組：console.error 會讓測試失敗（預期失敗，報告顯示 ✘ 但計為通過）', async ({ page, home }) => {
  test.fail(true, '刻意觸發 console.error，守門必須讓這個測試失敗');
  await home.goto();
  await expect(home.title).toBeVisible();
  await page.evaluate(() => console.error('e2e console-guard probe'));
});
