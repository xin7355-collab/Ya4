/**
 * 顏色工具：讀元素實際看到的前景／背景色，計算 WCAG 對比度與相對亮度。
 */
import type { Locator } from '@playwright/test';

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
