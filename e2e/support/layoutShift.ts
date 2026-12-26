/**
 * 「出現以後不再移動」的檢查（APP_SPEC §3.4；在瀏覽器內執行）：每一格畫面記下所有可以點的東西
 * （按鈕、連結、分頁、輸入框、標題、清單列）在內容裡的位置，同一個東西出現以後位置又變了就記一筆。
 *
 * 為什麼要：晚一步回來的資料插在上面，會把下面的東西往下推；正要按的人會按到別的東西上。
 * 2026-12-26 場地頁的攤位清單就這樣把「打電話」推走，CI 偶爾按到清單上（「大腸包小腸」），看起來像測試不穩定。
 *
 * - 位置用「在捲動內容裡的位置」（畫面位置＋外層捲動量），捲動本身不算移動。
 * - 名稱換了（例：「臺中市」變成「臺中市，13 個場地」）不比：內容本來就在更新。
 * - 地圖上的標記不算：標記要先量到自己的大小，才排得開（出現後一兩格內調整幾個像素）。地圖整塊被推走時，
 *   它下面的東西也會被推走，照樣記得到。
 */
import type { Page } from '@playwright/test';

import { HEADING_SELECTOR } from './layout';

const SHIFT_LOG_KEY = '__VENDORLIFE_SHIFTS_E2E__';
/** 首頁、縣市頁的地圖（標記畫在裡面） */
const MAPS = '[data-testid="taiwan-map"], [data-testid="county-map"]';
/** 差不到這麼多像素不算（四捨五入、外框粗細） */
const TOLERANCE_PX = 4;

export async function installShiftLog(page: Page) {
  await page.addInitScript(
    ([key, tolerance, maps, heading]) => {
      const log: string[] = [];
      (window as unknown as Record<string, unknown>)[key] = log;
      const seen = new Map<Element, { y: number; label: string }>();
      const nameOf = (el: Element) =>
        (el.getAttribute('aria-label') ?? el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
      const contentTop = (el: Element) => {
        let y = el.getBoundingClientRect().top + window.scrollY;
        for (let p = el.parentElement; p; p = p.parentElement) y += p.scrollTop;
        return Math.round(y);
      };
      const tick = () => {
        const targets = document.querySelectorAll(
          `${heading},[role=button],[role=link],[role=tab],[role=listitem],input,textarea`,
        );
        for (const el of Array.from(targets)) {
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0 || el.closest(maps)) continue;
          const now = { y: contentTop(el), label: nameOf(el) };
          const before = seen.get(el);
          if (before && before.label === now.label && Math.abs(before.y - now.y) >= tolerance) {
            log.push(`「${now.label}」${before.y} → ${now.y}`);
          }
          seen.set(el, now);
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    },
    [SHIFT_LOG_KEY, TOLERANCE_PX, MAPS, HEADING_SELECTOR] as const,
  );
}

/** 到目前為止出現以後又移動的東西（空陣列＝都沒動）。沒裝就丟錯，免得「沒動」其實是沒在看 */
export async function shiftedElements(page: Page): Promise<string[]> {
  const log = await page.evaluate(
    (key) => (window as unknown as Record<string, string[] | undefined>)[key] ?? null,
    SHIFT_LOG_KEY,
  );
  if (log === null) throw new Error('位移紀錄沒裝：先 installShiftLog(page) 再開頁面');
  return log;
}
