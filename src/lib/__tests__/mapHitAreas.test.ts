import { describe, expect, it } from '@jest/globals';

import {
  MIN_HIT_RADIUS_PT,
  boxesOverlap,
  hitRadiusUnits,
  labelBox,
  labelsCoveredBy,
  nearestCircleCell,
  polygonPath,
  type Point,
} from '../mapHitAreas';

/** 射線法（測試用）：點是否在多邊形內 */
function inside(p: Point, poly: readonly Point[]): boolean {
  let result = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) result = !result;
  }
  return result;
}

const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const at = (c: Point, r: number, angle: number): Point => [c[0] + r * Math.cos(angle), c[1] + r * Math.sin(angle)];

/** 固定種子的亂數（測試結果每次一樣） */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

describe('labelBox', () => {
  it('以代表點為中心，寬＝字數 × 字級、高＝字級 × 倍數', () => {
    expect(labelBox([100, 50], 3, 28)).toEqual({ x: 58, y: 36, width: 84, height: 28 });
    expect(labelBox([0, 0], 2, 10, 1.1)).toEqual({ x: -10, y: -5.5, width: 20, height: 11 });
  });
  it('字數為 0 或負數時寬度是 0（不會變成反向的框）', () => {
    expect(labelBox([5, 5], 0, 10).width).toBe(0);
    expect(labelBox([5, 5], -2, 10).width).toBe(0);
  });
});

describe('hitRadiusUnits', () => {
  it('換算成螢幕 22pt 的 SVG 長度', () => {
    expect(MIN_HIT_RADIUS_PT).toBe(22);
    expect(hitRadiusUnits(0.5)).toBe(44);
    expect(hitRadiusUnits(288 / 980) * (288 / 980)).toBeCloseTo(22, 10);
    expect(hitRadiusUnits(2, 30)).toBe(15);
  });
  it('寬度還沒量到（0、負數、NaN、Infinity）時回傳 0，不畫巨大的圓', () => {
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) expect(hitRadiusUnits(bad)).toBe(0);
  });
});

describe('boxesOverlap／labelsCoveredBy', () => {
  const a = { x: 0, y: 0, width: 10, height: 10 };
  it('只碰到邊不算重疊', () => {
    expect(boxesOverlap(a, { x: 10, y: 0, width: 5, height: 5 })).toBe(false);
    expect(boxesOverlap(a, { x: 0, y: 10, width: 5, height: 5 })).toBe(false);
    expect(boxesOverlap(a, { x: 9.9, y: 9.9, width: 5, height: 5 })).toBe(true);
    expect(boxesOverlap(a, { x: 2, y: 2, width: 1, height: 1 })).toBe(true);
  });
  it('被別的代碼的框蓋到才算；自己的標記不算', () => {
    const labels = [
      { code: 'A', box: a },
      { code: 'B', box: { x: 50, y: 50, width: 10, height: 10 } },
      { code: 'C', box: { x: 100, y: 0, width: 10, height: 10 } },
    ];
    const covers = [
      { code: 'A', box: { x: 5, y: 5, width: 10, height: 10 } }, // A 自己的標記：不算
      { code: 'A', box: { x: 55, y: 55, width: 10, height: 10 } }, // 蓋到 B
      { code: 'Z', box: { x: 110, y: 0, width: 10, height: 10 } }, // 只碰到 C 的邊
    ];
    expect([...labelsCoveredBy(labels, covers)]).toEqual(['B']);
    expect(labelsCoveredBy(labels, []).size).toBe(0);
  });
});

describe('nearestCircleCell', () => {
  const c: Point = [100, 100];

  it('沒有競爭者：外切多邊形，半徑內的點全都在裡面、1.1 倍外的都不在', () => {
    const cell = nearestCircleCell(c, 30, []);
    expect(cell.length).toBe(48);
    for (let i = 0; i < 360; i += 1) {
      const a = (i * Math.PI) / 180;
      expect(inside(at(c, 29.99, a), cell)).toBe(true);
      expect(inside(at(c, 33, a), cell)).toBe(false);
    }
  });

  it('切到二等分線為止：靠競爭者那側只到中點，另一側維持半徑', () => {
    const other: Point = [140, 100]; // 距離 40 < 2r
    const cell = nearestCircleCell(c, 30, [other]);
    for (const p of cell) expect(p[0]).toBeLessThanOrEqual(120 + 1e-9);
    expect(inside([119.5, 100], cell)).toBe(true);
    expect(inside([120.5, 100], cell)).toBe(false);
    expect(inside([70.5, 100], cell)).toBe(true);
    // 競爭者自己的位置不在點擊區
    expect(inside(other, cell)).toBe(false);
  });

  it('同一點的競爭者略過、遠到切不到的競爭者略過', () => {
    const full = nearestCircleCell(c, 30, []);
    expect(nearestCircleCell(c, 30, [c])).toEqual(full);
    expect(nearestCircleCell(c, 30, [[200, 100]])).toEqual(full);
  });

  it('被包圍到只剩一小塊時仍然包含圓心', () => {
    const ring: Point[] = [0, 1, 2, 3, 4, 5].map((k) => at(c, 4, (k * Math.PI) / 3));
    const cell = nearestCircleCell(c, 30, ring);
    expect(cell.length).toBeGreaterThanOrEqual(3);
    expect(inside(c, cell)).toBe(true);
    for (const p of cell) expect(dist(p, c)).toBeLessThanOrEqual(2 / Math.cos(Math.PI / 6) + 1e-9);
  });

  it('半徑不合理時回傳空陣列', () => {
    for (const bad of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) expect(nearestCircleCell(c, bad, [])).toEqual([]);
  });

  it('隨機案例：圓內（0.98r）的點在點擊區裡 ⇔ 離圓心比離每個競爭者都近', () => {
    const rand = rng(20261204);
    let checked = 0;
    for (let round = 0; round < 40; round += 1) {
      const center: Point = [rand() * 400, rand() * 400];
      const r = 10 + rand() * 60;
      const competitors: Point[] = Array.from({ length: 1 + Math.floor(rand() * 6) }, () => at(center, rand() * 2.5 * r, rand() * 2 * Math.PI));
      const cell = nearestCircleCell(center, r, competitors);
      for (let k = 0; k < 60; k += 1) {
        const p = at(center, Math.sqrt(rand()) * 0.98 * r, rand() * 2 * Math.PI);
        const own = dist(p, center);
        const nearestOther = Math.min(...competitors.map((o) => dist(p, o)));
        if (Math.abs(own - nearestOther) < 0.01 * r) continue; // 太靠近二等分線，數值誤差不判斷
        expect(inside(p, cell)).toBe(own < nearestOther);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(1500);
  });
});

describe('polygonPath', () => {
  it('M/L/Z 絕對座標、去掉多餘的 0', () => {
    expect(
      polygonPath([
        [1, 2],
        [3.25, 4],
        [5, 6.04],
      ]),
    ).toBe('M1 2L3.3 4L5 6Z');
    expect(polygonPath([[1.234, 5]], 2)).toBe('');
    expect(
      polygonPath(
        [
          [1.234, 5],
          [2, 2],
          [0, 0],
        ],
        2,
      ),
    ).toBe('M1.23 5L2 2L0 0Z');
  });
});
