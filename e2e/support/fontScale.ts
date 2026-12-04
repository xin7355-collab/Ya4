/**
 * 網頁版模擬 iPhone「更大的文字」（動態字級，DESIGN §3.1）：react-native-web 拿不到系統字級（fontScale 永遠是 1），
 * 這裡直接把畫面上每一段文字的字級與行高乘上倍率，再看版面。
 *
 * - 倍率（iOS 的實際值）：最大的一般字級 1.353（設定 → 輔助使用 → 顯示與文字大小 → 更大的文字，不開「更大的輔助使用字級」
 *   拉到最右）；最大的輔助字級 AX5 3.571（開「更大的輔助使用字級」拉到最右）。
 * - 有放大上限的位置照 iOS 的上限放大：分頁（role=tab：底部分頁標籤、清單／地圖切換）最多 1.5 倍（FontScaleCap）。
 *   chip、行動列、地圖按鈕與標記在模擬裡照樣放大到倍率——比 iOS 嚴格，目前也都放得下。
 * - 只放大當下畫面上的字：之後才出現的（打開選單、換頁）不會放大，要在出現後再呼叫一次。
 */
import type { Page } from '@playwright/test';

import { FontScaleCap } from '../../src/constants/fontScale';

/** iOS 最大的一般字級（UIContentSizeCategory.extraExtraExtraLarge）的倍率 */
export const LARGEST_STANDARD_SCALE = 1.353;
/** iOS 最大的輔助字級（accessibilityExtraExtraExtraLarge，AX5）的倍率 */
export const LARGEST_ACCESSIBILITY_SCALE = 3.571;

export async function emulateFontScale(page: Page, scale: number): Promise<void> {
  await page.evaluate(
    ({ scale, tabCap }) => {
      const ownText = (el: Element) => Array.from(el.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim() !== '');
      // 先記下全部原本的字級再改：巢狀的字會繼承父層字級，邊量邊改會被放大兩次
      const plan = Array.from(document.querySelectorAll<HTMLElement>('body *'))
        .filter(ownText)
        .map((el) => {
          const cs = getComputedStyle(el);
          const k = el.closest('[role="tab"]') ? Math.min(scale, tabCap) : scale;
          return { el, k, size: parseFloat(cs.fontSize), line: cs.lineHeight === 'normal' ? null : parseFloat(cs.lineHeight) };
        });
      for (const { el, k, size, line } of plan) {
        el.style.fontSize = `${size * k}px`;
        if (line !== null) el.style.lineHeight = `${line * k}px`;
      }
    },
    { scale, tabCap: FontScaleCap.tabLabel },
  );
  // 等版面重排完（兩個畫格）
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
}

/**
 * 被截成「…」的字（看得到的）：
 * - 單行（numberOfLines={1} → white-space: nowrap＋text-overflow: ellipsis）：字的寬度 > 可用寬度
 * - 多行（numberOfLines={n} → -webkit-line-clamp）：拿掉行數限制後會變高
 * 不算：React Navigation 網頁版的頁首標題（role=heading 的單行字）——iOS 上是系統導覽列，由系統處理；
 * App 自己的字依 DESIGN §3.1 不設單行限制（chip、分頁標籤除外），jest fontScaling.test.ts 會擋。
 */
export async function findTruncatedText(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('body *'))) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      const cs = getComputedStyle(el);
      let cut = false;
      if (cs.whiteSpace === 'nowrap' && cs.textOverflow === 'ellipsis') {
        if (el.getAttribute('role') === 'heading') continue;
        cut = el.scrollWidth > el.clientWidth + 1;
      } else if (cs.webkitLineClamp && cs.webkitLineClamp !== 'none') {
        const before = el.getBoundingClientRect().height;
        const saved = [el.style.webkitLineClamp, el.style.display];
        el.style.webkitLineClamp = 'none';
        el.style.display = 'block';
        const after = el.getBoundingClientRect().height;
        [el.style.webkitLineClamp, el.style.display] = saved;
        cut = after > before + 2;
      }
      if (cut) out.push(`「${(el.textContent ?? '').trim().slice(0, 30)}」（寬 ${Math.round(r.width)}）`);
    }
    return Array.from(new Set(out));
  });
}
