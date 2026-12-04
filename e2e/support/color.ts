/**
 * 顏色工具：讀元素實際看到的前景／背景色，計算 WCAG 對比度與相對亮度。
 */
import type { Locator, Page } from '@playwright/test';

export type Rgb = [number, number, number];

export interface ElementColors {
  color: Rgb;
  /** 往上找到的第一個不透明（alpha > 0）背景色；都沒有就當白色（瀏覽器預設） */
  background: Rgb;
}

export async function readColors(locator: Locator): Promise<ElementColors> {
  const raw = await locator.evaluate((el) => {
    const parse = (s: string): number[] => (s.match(/[\d.]+/g) ?? []).map(Number);
    const color = parse(getComputedStyle(el).color);
    let bg: number[] = [255, 255, 255];
    for (let a: Element | null = el; a; a = a.parentElement) {
      const c = parse(getComputedStyle(a).backgroundColor);
      const alpha = c.length >= 4 ? c[3] : 1;
      if (c.length >= 3 && alpha > 0) {
        bg = c.slice(0, 3);
        break;
      }
    }
    return { color: color.slice(0, 3), background: bg };
  });
  return { color: raw.color as Rgb, background: raw.background as Rgb };
}

export function relativeLuminance([r, g, b]: Rgb): number {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrastRatio(a: Rgb, b: Rgb): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

export interface LowContrastReport {
  /** 檢查了幾段文字（0 代表頁面還沒畫出來，檢查形同虛設） */
  checked: number;
  /** 對比度不足的文字（最多 20 筆）：比值、門檻、文字開頭、前景與背景色 */
  offenders: string[];
}

/**
 * 掃描頁面上所有看得到的 HTML 文字（在瀏覽器內執行），找出對比度不足 WCAG AA 的：
 * 一般文字 4.5:1；大字（24px 以上，或粗體 18.66px 以上）3:1。
 * - 背景：往上找第一個 alpha > 0.5 的背景色（比 readColors 嚴一點：很淡的半透明疊色當作透明，往下層找真正的底色）。
 * - 不檢查：SVG 裡的字（地圖標籤另有底色與描邊）、inert 或 aria-hidden 的（網頁版沒在看的分頁）、
 *   停用的控制項（WCAG 對停用元件不要求對比度）。
 */
export async function findLowContrastText(page: Page): Promise<LowContrastReport> {
  return page.evaluate(() => {
    const parse = (s: string): number[] => (s.match(/[\d.]+/g) ?? []).map(Number);
    const lum = ([r, g, b]: number[]) => {
      const f = (v: number) => {
        const c = v / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const ratio = (a: number[], b: number[]) => {
      const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    const offenders: string[] = [];
    const seen = new Set<Element>();
    let checked = 0;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = (n.textContent ?? '').trim();
      const el = n.parentElement;
      if (!text || !el || seen.has(el)) continue;
      seen.add(el);
      if (el.closest('svg, [inert], [aria-hidden="true"], [aria-disabled="true"], :disabled')) continue;
      if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const style = getComputedStyle(el);
      const fg = parse(style.color);
      let bg = [255, 255, 255];
      for (let a: Element | null = el; a; a = a.parentElement) {
        const c = parse(getComputedStyle(a).backgroundColor);
        if (c.length >= 3 && (c.length >= 4 ? c[3] : 1) > 0.5) {
          bg = c.slice(0, 3);
          break;
        }
      }
      const size = parseFloat(style.fontSize);
      const large = size >= 24 || (Number(style.fontWeight) >= 700 && size >= 18.66);
      const need = large ? 3 : 4.5;
      const r = ratio(fg.slice(0, 3), bg);
      checked += 1;
      if (r < need) {
        offenders.push(`${r.toFixed(2)}（需要 ${need}）「${text.slice(0, 24)}」前景 rgb(${fg.slice(0, 3).join(',')})／背景 rgb(${bg.join(',')})`);
      }
    }
    return { checked, offenders: offenders.slice(0, 20) };
  });
}
