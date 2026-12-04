/**
 * 沒有名稱的控制項（VoiceOver 只會念「按鈕」，不知道按了會做什麼；DESIGN §8「讀屏」）。
 * 用 Playwright 的無障礙樹（aria snapshot，和 getByRole 同一套名稱計算）：每一行是「- 角色 "名稱"」，
 * 沒有名稱的寫成「- button」「- button:」（底下還有東西）或「- button [disabled]」。
 * 只看使用者能操作的角色；圖片（lucide 圖示、地圖 SVG）在網頁版的念法與 iOS 不同，不在這裡檢查。
 */
import type { Page } from '@playwright/test';

const CONTROL_ROLES = [
  'button',
  'link',
  'tab',
  'checkbox',
  'switch',
  'radio',
  'combobox',
  'textbox',
  'searchbox',
  'slider',
  'spinbutton',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'option',
];

/** 「- 角色」後面直接是行尾、冒號或屬性（[disabled]），就是沒有名稱；有名稱的是「- 角色 "…"」。YAML 有時會把整行加上單引號 */
const UNNAMED = new RegExp(`^\\s*- '?(?:${CONTROL_ROLES.join('|')})(?=$|:|\\s\\[)`);

/** 這一頁（看得到的部分）沒有名稱的控制項，附上它在無障礙樹裡的上一行，方便找是哪一個 */
export async function findUnnamedControls(page: Page): Promise<string[]> {
  const lines = (await page.locator('body').ariaSnapshot()).split('\n');
  return lines.flatMap((line, i) => (UNNAMED.test(line) ? [`${line.trim()}（上一行：${(lines[i - 1] ?? '').trim()}）`] : []));
}
