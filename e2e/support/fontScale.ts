/**
 * 網頁版模擬 iPhone「更大的文字」（動態字級，DESIGN §3.1）。react-native-web 拿不到系統字級（fontScale 永遠是 1），分兩步：
 * 1. `installFontScale`（打開頁面前）：告訴 App 倍率，版面跟著字級算的地方才會算（src/hooks/useFontScale.ts：分頁列高度、
 *    縣市標記的大小、「附近」按鈕放哪裡、欄名與內容並排或換行）。
 * 2. `emulateFontScale`（畫面出來後）：把畫面上每一段文字的字級與行高乘上倍率，再看版面。
 *
 * - 倍率（iOS 的實際值）：最大的一般字級 1.353（設定 → 輔助使用 → 顯示與文字大小 → 更大的文字，不開「更大的輔助使用字級」
 *   拉到最右）；最大的輔助字級 AX5 3.571（開「更大的輔助使用字級」拉到最右）。
 * - 有放大上限的位置照 iOS 的上限放大（FontScaleCap）：分頁（role=tab：底部分頁標籤、清單／地圖切換）最多 1.5 倍、
 *   標題列右邊的按鈕 1.5 倍、地圖標記裡的字 1.2 倍（泡泡與群聚的大小照 1.2 倍算好）、疊在地圖上的按鈕（附近、看全縣市）1.5 倍、
 *   地圖資訊卡的標題 2 倍、
 *   含數字的文字（AppText 的 tabular）2.2 倍。chip、行動列在模擬裡照樣放大到倍率——比 iOS 嚴格，目前也都放得下。
 * - 排字照 iPhone（Yoga）的規則，不是瀏覽器的：
 *   文字與區塊最寬到父容器；沒寫 flexShrink／flex 的文字不會縮，所以「圖示＋文字」的列在 iPhone 上會多出圖示那麼寬，
 *   瀏覽器卻會自動縮（2026-12-27 以前 e2e 看不出來）；一個字詞比整行寬時從中間切開，瀏覽器則是整個超出去。
 * - 只放大當下畫面上的字：之後才出現的（打開選單、換頁）不會放大，要在出現後再呼叫一次。
 */
import type { Page } from '@playwright/test';

import { FontScaleCap } from '../../src/constants/fontScale';
import { HEADING_SELECTOR } from './layout';

/** iOS 最大的一般字級（UIContentSizeCategory.extraExtraExtraLarge）的倍率 */
export const LARGEST_STANDARD_SCALE = 1.353;
/** iOS 最大的輔助字級（accessibilityExtraExtraExtraLarge，AX5）的倍率 */
export const LARGEST_ACCESSIBILITY_SCALE = 3.571;

/** 與 App 的 FONT_SCALE_KEY 相同（src/hooks/useFontScale.ts） */
const FONT_SCALE_KEY = '__VENDORLIFE_FONT_SCALE_E2E__';

/** 之後打開的每一頁，App 都當成系統字級是 scale 倍（只影響「照字級算」的版面，字要再用 emulateFontScale 放大） */
export async function installFontScale(page: Page, scale: number): Promise<void> {
  await page.addInitScript(
    ([key, value]) => {
      (window as unknown as Record<string, unknown>)[key as string] = value;
    },
    [FONT_SCALE_KEY, scale] as const,
  );
}

export async function emulateFontScale(page: Page, scale: number): Promise<void> {
  await page.evaluate(
    ({ scale, cap, heading }) => {
      // 程式有寫 flexShrink: 1 或 flex: 1 的 class（react-native-web 一個樣式一個 class）
      const shrinkable = new Set<string>();
      for (const sheet of Array.from(document.styleSheets)) {
        for (const rule of Array.from(sheet.cssRules)) {
          if (!(rule instanceof CSSStyleRule) || rule.style.flexShrink !== '1') continue;
          for (const m of rule.selectorText.matchAll(/\.([\w-]+)/g)) shrinkable.add(m[1]);
        }
      }
      for (const el of Array.from(document.querySelectorAll<HTMLElement>('body div'))) {
        const cs = getComputedStyle(el);
        if (cs.maxWidth === 'none' && cs.position !== 'absolute') el.style.maxWidth = '100%';
      }

      const ownText = (el: Element) => Array.from(el.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim() !== '');
      // 先記下全部原本的字級再改：巢狀的字會繼承父層字級，邊量邊改會被放大兩次
      const plan = Array.from(document.querySelectorAll<HTMLElement>('body *'))
        .filter(ownText)
        .map((el) => {
          const cs = getComputedStyle(el);
          const caps = [
            el.closest('[role="tab"]') && cap.tabLabel,
            el.closest('[data-testid="header-button"]') && cap.headerButton,
            el.closest('[data-testid="taiwan-map"],[data-testid="cluster-marker"]') && cap.mapMarker,
            el.closest('[data-testid="county-map"],[data-testid="map-nearby"]') && cap.mapControl,
            el.closest(`[data-testid="map-bottom-card"] ${heading}`) && cap.mapCardTitle,
            cs.fontVariantNumeric.includes('tabular-nums') && /\d/.test(el.textContent ?? '') && cap.number,
          ].filter((c) => typeof c === 'number');
          return {
            el,
            k: Math.min(scale, ...caps),
            size: parseFloat(cs.fontSize),
            line: cs.lineHeight === 'normal' ? null : parseFloat(cs.lineHeight),
            inline: cs.display === 'inline',
            autoMin: cs.minWidth === 'auto',
            shrinks: el.style.flexShrink === '1' || Array.from(el.classList).some((c) => shrinkable.has(c)),
          };
        });
      for (const { el, k, size, line, inline, autoMin, shrinks } of plan) {
        el.style.fontSize = `${size * k}px`;
        if (line !== null) el.style.lineHeight = `${line * k}px`;
        if (inline) continue;
        // 只改瀏覽器自己的 auto（最長的字詞那麼寬）；程式寫的 minWidth 在 iPhone 上照樣有效，要留著
        if (autoMin) el.style.minWidth = '0px';
        if (!shrinks) el.style.flexShrink = '0';
      }
    },
    { scale, cap: FontScaleCap, heading: HEADING_SELECTOR },
  );
  // 等版面重排完（兩個畫格）
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
}

/**
 * 被截成「…」的字（看得到的）：
 * - 單行（numberOfLines={1} → white-space: nowrap＋text-overflow: ellipsis）：字的寬度 > 可用寬度
 * - 多行（numberOfLines={n} → -webkit-line-clamp）：拿掉行數限制後會變高
 * 不算：React Navigation 網頁版的頁首標題（標題的單行字）——iOS 上是系統導覽列，由系統處理；
 * App 自己的字依 DESIGN §3.1 不設單行限制（chip、分頁標籤除外），jest fontScaling.test.ts 會擋。
 */
export async function findTruncatedText(page: Page): Promise<string[]> {
  return page.evaluate((heading) => {
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('body *'))) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      const cs = getComputedStyle(el);
      let cut = false;
      if (cs.whiteSpace === 'nowrap' && cs.textOverflow === 'ellipsis') {
        if (el.matches(heading)) continue;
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
  }, HEADING_SELECTOR);
}

/**
 * 左右跑出去的字（看得到的）：超出所在的區塊、按鈕的框或畫面。
 * findHorizontalOverflow 看不出來：上下捲動的區塊會把超出去的部分裁掉，整頁沒有變寬，字卻少了一截；
 * 並排的按鈕也一樣，字蓋到隔壁那顆、整頁寬度不變（2026-12-27 的「Google 地圖」）。
 * 不算：可以左右捲動的列、地圖上的標記（位置與大小由 countyMarkerLayout.test.ts 檢查）、頁首標題（iOS 是系統導覽列）。
 */
export async function findSpilledText(page: Page): Promise<string[]> {
  return page.evaluate((heading) => {
    const ownText = (el: Element) => Array.from(el.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim() !== '');
    const sideScroller = (el: Element) => {
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        if (/auto|scroll/.test(getComputedStyle(a).overflowX) && a.scrollWidth > a.clientWidth) return true;
      }
      return false;
    };
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('body *')).filter(ownText)) {
      if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'inline' || (cs.whiteSpace === 'nowrap' && el.matches(heading))) continue;
      if (el.closest('[data-testid="taiwan-map"],[data-testid="county-map"]') || sideScroller(el)) continue;
      const parent = el.parentElement!;
      const pcs = getComputedStyle(parent);
      const pr = parent.getBoundingClientRect();
      const control = el.closest('[role="button"],[role="link"],[role="tab"],[role="radio"],[role="checkbox"]')?.getBoundingClientRect();
      const left = Math.max(0, pr.left + parseFloat(pcs.paddingLeft), control?.left ?? 0);
      const right = Math.min(document.documentElement.clientWidth, pr.right - parseFloat(pcs.paddingRight), control?.right ?? Infinity);
      const r = el.getBoundingClientRect();
      // 字比自己的框寬（一個字詞放不下）時 scrollWidth 會比較大
      const over = Math.max(left - r.left, r.right - right, el.scrollWidth - el.clientWidth);
      if (over > 1.5) out.push(`「${(el.textContent ?? '').trim().slice(0, 20)}」（超出 ${Math.round(over)}）`);
    }
    return Array.from(new Set(out));
  }, HEADING_SELECTOR);
}

/**
 * 從中間換行的日期、金額、時間：「2026/12/28」斷成「2026/12/2」「8」會看錯截止日，「NT$4,500」斷成「NT$4,50」「0」像另一個價錢。
 * 含數字的文字都用 AppText 的 tabular，放大上限（FontScaleCap.number）讓一個日期、一個金額在 320pt 寬也放得進一行。
 */
export async function findBrokenNumbers(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      if (!el || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      // 前面接英文字母、@ 或小數點的不算（「taiwan-atlas@2021.9.20」是套件版本，從哪裡斷都看得懂）
      for (const m of (node.textContent ?? '').matchAll(/(?<![\w@.])(?:NT\$)?\d[\d,/.:]*\d/g)) {
        const range = document.createRange();
        range.setStart(node, m.index);
        range.setEnd(node, m.index + m[0].length);
        const tops = new Set(Array.from(range.getClientRects()).map((r) => Math.round(r.top)));
        if (tops.size > 1) out.push(`${m[0]}（在「${(node.textContent ?? '').trim().slice(0, 24)}」）`);
      }
    }
    return Array.from(new Set(out));
  });
}

/**
 * 被旁邊的東西擠成一條的字：排了三行以上、平均一行不超過三個字，而且那一條不到畫面的一半寬。
 * 字沒被截斷、也沒跑出去，但「黃昏市場」一個字一行、一句說明折成十一行（2026-12-27 的分類磚與首頁說明）很難讀，
 * 還會把下面的內容推到畫面外。放不下就該換到下一行、用整行寬。
 */
export async function findSqueezedText(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const half = document.documentElement.clientWidth / 2;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      const text = (node.textContent ?? '').trim();
      if (text.length < 3 || !el || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      if (el.closest('[data-testid="taiwan-map"],[data-testid="county-map"]')) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const tops = Array.from(range.getClientRects()).filter((r) => r.width > 0).map((r) => Math.round(r.top));
      const lines = new Set(tops).size;
      const width = el.getBoundingClientRect().width;
      if (lines >= 3 && text.length / lines <= 3 && width < half) out.push(`「${text.slice(0, 20)}」（${text.length} 個字排 ${lines} 行、寬 ${Math.round(width)}）`);
    }
    return Array.from(new Set(out));
  });
}

/**
 * 可以捲動的內容區還看得到多高，佔整個畫面的比例（取最高的那一個；`within` 限定在對話框裡找）。
 * 固定不動的標題列、操作列、按鈕會隨字級長高：字都沒被截斷、也沒有左右溢出，內容卻被擠到一點都看不到。
 * 示意資料橫幅不算（正式資料沒有）：先藏起來再量。
 */
export async function visibleScrollRatio(page: Page, within = 'body'): Promise<number> {
  await page.addStyleTag({ content: '[data-testid="demo-mode-banner"] { display: none !important; }' });
  return page.evaluate((root) => {
    const heights = Array.from(document.querySelectorAll<HTMLElement>(`${root} *`))
      .filter((el) => /auto|scroll/.test(getComputedStyle(el).overflowY) && el.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
      .map((el) => {
        const r = el.getBoundingClientRect();
        return Math.min(r.bottom, window.innerHeight) - Math.max(r.top, 0);
      });
    return Math.max(0, ...heights) / window.innerHeight;
  }, within);
}
