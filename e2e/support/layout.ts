/**
 * 版面檢查（在瀏覽器內執行）：找出超出視窗寬度、會造成左右捲動或被裁切的元素。
 *
 * 規則：
 * - 整頁（html／body）不得比視窗寬。
 * - 任何「看得到」的元素右緣不得超過視窗右緣（容許 1px 誤差）、左緣不得小於 0。
 * - 例外：位於「刻意設計成可左右捲動」的容器裡（overflow-x: auto/scroll，例如區域 chip 列、篩選 chip 列），
 *   那是預期中的橫向捲動，不算溢出。
 * - 例外：被祖先裁切（overflow-x: hidden/clip，或 <svg> 的視窗；縣市地圖放大後，區界 path 本來就會延伸到 SVG 可視範圍外）
 *   而且該祖先本身完全在視窗內——看得到的部分不可能超出視窗。祖先自己超出視窗時，祖先會被抓出來。
 *   這條看不出「字被切掉一截」：上下捲動的區塊也會裁掉左右超出的部分（2026-12-27 首頁圖例、「電：未提供資料」），
 *   由 support/fontScale.ts 的 findSpilledText 檢查。
 */
import { expect, type Locator, type Page } from '@playwright/test';

/**
 * 標題（給 CSS 選擇器與 `el.matches` 用；測試裡要找特定的標題照樣用 getByRole('heading')）。
 * react-native-web 0.22（SDK 59）起標題只有 <h1>～<h6> 這個標籤，不再另外寫 role="heading"；0.21（SDK 58）兩個都有。
 */
export const HEADING_SELECTOR = ':is([role="heading"],h1,h2,h3,h4,h5,h6)';

export interface OverflowReport {
  viewportWidth: number;
  documentScrollWidth: number;
  offenders: string[];
}

export async function findHorizontalOverflow(page: Page): Promise<OverflowReport> {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const offenders: string[] = [];
    const inHorizontalScroller = (el: Element): boolean => {
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        const ox = getComputedStyle(a).overflowX;
        if ((ox === 'auto' || ox === 'scroll') && a.scrollWidth > a.clientWidth) return true;
      }
      return false;
    };
    const clippedInsideViewport = (el: Element): boolean => {
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        const ox = getComputedStyle(a).overflowX;
        const clips = ox === 'hidden' || ox === 'clip' || a.tagName.toLowerCase() === 'svg';
        if (!clips) continue;
        const r = a.getBoundingClientRect();
        return r.right <= vw + 1 && r.left >= -1;
      }
      return false;
    };
    for (const el of Array.from(document.querySelectorAll('body *'))) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.right <= vw + 1 && r.left >= -1) continue;
      if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      if (inHorizontalScroller(el)) continue;
      if (clippedInsideViewport(el)) continue;
      const label = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 40);
      offenders.push(`<${el.tagName.toLowerCase()}> 左 ${Math.round(r.left)}／右 ${Math.round(r.right)}（視窗 ${vw}）「${label}」`);
    }
    return {
      viewportWidth: vw,
      documentScrollWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
      offenders: offenders.slice(0, 20),
    };
  });
}

/**
 * 等東西停好再量：每 100ms 量一次，連續 3 次每個數字都差不到 0.5px 才算停好，回傳停好時的數字。
 * 進場動畫一開始 `toBeVisible` 就成立了，這時量到的位置、大小都是半路的值（摘要卡往上滑、縣市標記先放大再縮回）；
 * 動畫只有 0.25 秒左右，200ms 內幾乎不動就表示已經停了，不用固定等待。
 * @param read 回 null＝還找不到，繼續等
 */
export async function untilStill(read: () => Promise<number[] | null>, message: string): Promise<number[]> {
  const samples: (number[] | null)[] = [];
  await expect
    .poll(
      async () => {
        samples.push(await read());
        const recent = samples.slice(-3);
        const last = recent[recent.length - 1];
        if (recent.length < 3 || !last) return false;
        return last.every((_, i) => {
          const values = recent.map((s) => s?.[i] ?? Number.NaN);
          return Math.max(...values) - Math.min(...values) < 0.5;
        }) && recent.every((s) => s?.length === last.length);
      },
      { message, intervals: [100] },
    )
    .toBe(true);
  return samples[samples.length - 1] ?? [];
}

/**
 * 等一個東西停好，回傳它停好時的位置與大小。
 * 從底下滑上來的說明、選單，量之前先呼叫這個：react-native-web 0.22（SDK 59）起，一開始滑就有 role="dialog"
 * （0.21 要滑完才有），`toBeVisible` 之後馬上量會量到還在畫面外的位置。
 */
export async function stillBox(locator: Locator, message: string): Promise<{ x: number; y: number; width: number; height: number }> {
  const [x, y, width, height] = await untilStill(async () => {
    const box = await locator.boundingBox();
    return box && [box.x, box.y, box.width, box.height];
  }, message);
  return { x, y, width, height };
}

/**
 * 元素裡的某一段字畫成幾行（1＝沒有被拆開）。同一段字分在好幾個元素裡也算得出來：看的是畫面上的位置，不看標籤怎麼切。
 * 用在「這幾個字要在同一行」：例「春節休市」不能變成「春節休」「市」兩行。
 */
export async function visualLineCount(container: Locator, text: string): Promise<number> {
  return container.evaluate((root, wanted) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes: { node: Text; start: number }[] = [];
    let all = '';
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      nodes.push({ node: n as Text, start: all.length });
      all += n.nodeValue ?? '';
    }
    const at = all.indexOf(wanted);
    if (at < 0) return 0;
    const tops = new Set<number>();
    for (let i = at; i < at + wanted.length; i++) {
      const { node, start } = nodes.filter((x) => x.start <= i).at(-1)!;
      const range = document.createRange();
      range.setStart(node, i - start);
      range.setEnd(node, i - start + 1);
      const rect = range.getBoundingClientRect();
      if (rect.width > 0) tops.add(Math.round(rect.top));
    }
    return tops.size;
  }, text);
}
