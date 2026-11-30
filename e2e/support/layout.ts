/**
 * 版面檢查（在瀏覽器內執行）：找出超出視窗寬度、會造成左右捲動或被裁切的元素。
 *
 * 規則：
 * - 整頁（html／body）不得比視窗寬。
 * - 任何「看得到」的元素右緣不得超過視窗右緣（容許 1px 誤差）、左緣不得小於 0。
 * - 例外：位於「刻意設計成可左右捲動」的容器裡（overflow-x: auto/scroll，例如區域 chip 列、篩選 chip 列），
 *   那是預期中的橫向捲動，不算溢出。
 */
import type { Page } from '@playwright/test';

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
    for (const el of Array.from(document.querySelectorAll('body *'))) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.right <= vw + 1 && r.left >= -1) continue;
      if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      if (inHorizontalScroller(el)) continue;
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
