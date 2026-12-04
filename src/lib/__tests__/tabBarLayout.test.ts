/**
 * 分頁列高度跟著分頁標籤的字級長高（src/lib/tabBarLayout.ts）。
 * iOS 的字級倍率（RN 的 fontScale）：預設 1；「更大的文字」最大的一般字級 1.353；輔助字級 AX1–AX5 為 1.786、2.143、2.643、3.143、3.571；
 * 比預設小的字級 0.823–0.941。
 */
import { describe, expect, it } from '@jest/globals';

import { FontScaleCap } from '@/constants/fontScale';
import { TAB_BAR_BASE_HEIGHT, TAB_LABEL_LINE_HEIGHT, tabBarContentHeight, tabLabelScale } from '@/lib/tabBarLayout';

describe('tabLabelScale：標籤實際放大的倍率', () => {
  it('預設字級＝1；比預設小的字級也當 1（分頁列不變矮）', () => {
    expect(tabLabelScale(1)).toBe(1);
    expect(tabLabelScale(0.823)).toBe(1);
    expect(tabLabelScale(0.941)).toBe(1);
  });

  it('一般字級照系統倍率放大（最大 1.353 還在上限內）', () => {
    expect(tabLabelScale(1.118)).toBe(1.118);
    expect(tabLabelScale(1.353)).toBe(1.353);
  });

  it('輔助字級一律停在上限 1.5（DESIGN §3.1）', () => {
    expect(FontScaleCap.tabLabel).toBe(1.5);
    for (const ax of [1.786, 2.143, 2.643, 3.143, 3.571]) expect(tabLabelScale(ax)).toBe(1.5);
    expect(tabLabelScale(1.5)).toBe(1.5);
  });

  it('拿不到倍率（NaN、0、負數、無限大）當 1，不讓分頁列消失或無限長高', () => {
    for (const bad of [Number.NaN, 0, -1, Number.POSITIVE_INFINITY]) expect(tabLabelScale(bad)).toBe(1);
  });
});

describe('tabBarContentHeight：分頁列內容高度（不含底部安全區）', () => {
  it('預設字級 56pt（中文標籤需要比 React Navigation 預設的 49pt 高）', () => {
    expect(TAB_BAR_BASE_HEIGHT).toBe(56);
    expect(tabBarContentHeight(1)).toBe(56);
    expect(tabBarContentHeight(0.823)).toBe(56);
  });

  it('標籤行高放大多少、分頁列就加高多少，進位到整數 pt', () => {
    // 56 + 16 × 0.353 = 61.648 → 62
    expect(tabBarContentHeight(1.353)).toBe(62);
    // 56 + 16 × 0.118 = 57.888 → 58
    expect(tabBarContentHeight(1.118)).toBe(58);
  });

  it('輔助字級停在上限：56 + 16 × 0.5 = 64pt，再大的字級也一樣', () => {
    expect(TAB_LABEL_LINE_HEIGHT).toBe(16);
    expect(tabBarContentHeight(1.5)).toBe(64);
    expect(tabBarContentHeight(3.571)).toBe(64);
  });

  it('放大後放得下：上下內距 5＋圖示框 28＋放大後的標籤行高 ≤ 分頁列高度', () => {
    for (const s of [1, 1.118, 1.235, 1.353, 1.5, 1.786, 3.571]) {
      const label = TAB_LABEL_LINE_HEIGHT * tabLabelScale(s);
      expect(5 + 28 + label + 5).toBeLessThanOrEqual(tabBarContentHeight(s));
    }
  });
});
