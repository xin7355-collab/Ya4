/**
 * 地圖底部資訊卡的高度上限（mapCardLayout.ts）。
 * 固定不捲的部分（標題列＋按鈕＋留白）一般字級約 136pt，標題兩行約 162pt，有 Home 指示條的機型再加 34pt；
 * 字放到最大時約 230～300pt。
 */
import { describe, expect, it } from '@jest/globals';

import { mapCardMaxHeight } from '../mapCardLayout';

/** 沒有 Home 指示條的機型（iPhone SE 放大顯示、iPhone SE）與有的（iPhone 16、iPhone 16 Pro Max）：視窗高度、指示條高度 */
const PHONES = [
  { height: 568, homeIndicator: 0 },
  { height: 667, homeIndicator: 0 },
  { height: 852, homeIndicator: 34 },
  { height: 956, homeIndicator: 34 },
];
const WINDOWS = PHONES.map((p) => p.height);

describe('mapCardMaxHeight', () => {
  it('一般字級：整張卡最多六成（標題兩行、有 Home 指示條也一樣）', () => {
    for (const { height, homeIndicator } of PHONES) {
      for (const fixed of [0, 80, 136, 162]) {
        expect(mapCardMaxHeight(height, fixed + homeIndicator)).toBe(Math.round(height * 0.6));
      }
    }
  });

  it('字放大、標題與按鈕變高：內容區至少留視窗的三成', () => {
    for (const h of WINDOWS) {
      for (const fixed of [230, 270, 300]) {
        const max = mapCardMaxHeight(h, fixed);
        expect(max - fixed).toBeGreaterThanOrEqual(Math.floor(h * 0.3));
        expect(max).toBeGreaterThanOrEqual(Math.round(h * 0.6));
      }
    }
  });

  it('再高也不超過八成五：地圖和上面的返回鍵不能整個被蓋住', () => {
    for (const h of WINDOWS) expect(mapCardMaxHeight(h, h)).toBe(Math.round(h * 0.85));
  });

  it('固定的部分越高，卡片越高（不會變矮）', () => {
    for (const h of WINDOWS) {
      const heights = Array.from({ length: 60 }, (_, i) => mapCardMaxHeight(h, i * 10));
      expect(heights).toEqual([...heights].sort((a, b) => a - b));
    }
  });
});
