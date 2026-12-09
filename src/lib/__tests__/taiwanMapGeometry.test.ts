/**
 * 全台圖的點擊範圍（DESIGN §6.1、APP_SPEC §4.1）：用真的地圖資產驗證。
 * 寬度：iPhone SE（320pt）與 iPhone 13（390pt）首頁的地圖寬（左右各留 Spacing.lg）。
 */

import { describe, expect, it } from '@jest/globals';

import { taiwanMap } from '@/assets/maps';
import { SMALL_COUNTY_CODES } from '@/constants/regions';
import { Spacing } from '@/constants/theme';

import { MIN_HIT_RADIUS_PT, type Point } from '../mapHitAreas';
import type { SvgBox } from '../svgPath';
import {
  TAIWAN_LABEL_SIZE,
  buildTaiwanGeometry,
  countyLabelBox,
  smallCountyHitAreas,
  type TaiwanCountyGeom,
} from '../taiwanMapGeometry';

/** 臺中市（形狀大、名稱一定放得下的縣市，拿來測標籤位置） */
const TAICHUNG = '66000';

const geometry = buildTaiwanGeometry(taiwanMap);
const byCode = new Map(geometry.counties.map((c) => [c.code, c]));
const main = geometry.counties.filter((c) => c.inset === null);
const shown = geometry.counties.filter((c) => c.showLabel);
const WIDTHS = [320, 390].map((w) => w - Spacing.lg * 2);
const pxPerUnitAt = (mapWidth: number) => mapWidth / geometry.viewBox.width;

/** 射線法 */
function inside(p: Point, poly: readonly Point[]): boolean {
  let result = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) result = !result;
  }
  return result;
}
const inBox = (p: Point, b: SvgBox) => p[0] >= b.x && p[0] <= b.x + b.width && p[1] >= b.y && p[1] <= b.y + b.height;
const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const overlapArea = (a: SvgBox, b: SvgBox) => {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
};
const name = (c: TaiwanCountyGeom) => c.name;

describe('buildTaiwanGeometry', () => {
  it('22 縣市；viewBox 包住本島與三個插圖框', () => {
    expect(geometry.counties).toHaveLength(22);
    const { viewBox } = geometry;
    for (const inset of taiwanMap.insets) {
      const [x, y, w, h] = inset.frame;
      expect(x).toBeGreaterThanOrEqual(viewBox.x);
      expect(y).toBeGreaterThanOrEqual(viewBox.y);
      expect(x + w).toBeLessThanOrEqual(viewBox.x + viewBox.width);
      expect(y + h).toBeLessThanOrEqual(viewBox.y + viewBox.height);
    }
  });

  it('名稱：臺中市一定有；插圖框裡的金門、馬祖沒有（框上有名稱）；小縣市太小不放', () => {
    expect(byCode.get(TAICHUNG)?.showLabel).toBe(true);
    expect(byCode.get('09020')?.showLabel).toBe(false);
    expect(byCode.get('09007')?.showLabel).toBe(false);
    for (const code of ['10020', '10018', '10017']) expect(byCode.get(code)?.showLabel).toBe(false);
    expect(shown.length).toBeGreaterThanOrEqual(15);
  });

  it('畫出來的名稱彼此不重疊（名稱點擊範圍也就不會重疊）', () => {
    for (const a of shown) {
      for (const b of shown) {
        if (a.code >= b.code) continue;
        expect([name(a), name(b), overlapArea(countyLabelBox(a), countyLabelBox(b))]).toEqual([name(a), name(b), 0]);
      }
    }
  });

  it('名稱框＝字數 × 字級、以代表點為中心', () => {
    const taichung = byCode.get(TAICHUNG) as TaiwanCountyGeom;
    const box = countyLabelBox(taichung);
    expect(box.width).toBe(taichung.shortName.length * TAIWAN_LABEL_SIZE);
    expect(box.height).toBe(TAIWAN_LABEL_SIZE);
    expect(box.x + box.width / 2).toBeCloseTo(taichung.labelPoint[0], 10);
    expect(box.y + box.height / 2).toBeCloseTo(taichung.labelPoint[1], 10);
  });
});

describe('名稱不壓在小縣市上（以前嘉義縣的名稱整個蓋住嘉義市，點「嘉義縣」會進嘉義市）', () => {
  const smallMain = main.filter((c) => SMALL_COUNTY_CODES.includes(c.code));

  it('本島的小縣市有 4 個：嘉義市、新竹市、基隆市、澎湖縣', () => {
    expect(smallMain.map(name).sort()).toEqual(['嘉義市', '基隆市', '新竹市', '澎湖縣'].sort());
  });

  it.each(smallMain.map((c) => [c.name, c] as const))('%s：別的縣市名稱框不含它的代表點、蓋到它的外框不超過 10%%', (_n, small) => {
    const area = small.box.width * small.box.height;
    for (const other of shown) {
      if (other.code === small.code) continue;
      const box = countyLabelBox(other);
      expect([other.name, inBox(small.labelPoint, box)]).toEqual([other.name, false]);
      expect([other.name, overlapArea(box, small.box) / area <= 0.1]).toEqual([other.name, true]);
    }
  });
});

describe.each(WIDTHS.map((w) => [w + Spacing.lg * 2, w] as const))('小縣市放大點擊區（螢幕寬 %ipt）', (_screen, mapWidth) => {
  const pxPerUnit = pxPerUnitAt(mapWidth);
  const hits = smallCountyHitAreas(geometry, SMALL_COUNTY_CODES, pxPerUnit);
  const radius = MIN_HIT_RADIUS_PT / pxPerUnit;

  it('本島 4 個小縣市各一個；金門、馬祖用插圖框，不另外畫', () => {
    expect(hits.map((h) => h.name).sort()).toEqual(['嘉義市', '基隆市', '新竹市', '澎湖縣'].sort());
    for (const h of hits) expect(h.d).toMatch(/^M[\d. L-]+Z$/);
  });

  it.each(['嘉義市', '新竹市', '基隆市', '澎湖縣'])('%s：包含自己的代表點、不含任何別的縣市代表點', (countyName) => {
    const hit = hits.find((h) => h.name === countyName);
    expect(hit).toBeDefined();
    if (!hit) return;
    const own = byCode.get(hit.code) as TaiwanCountyGeom;
    expect(inside(own.labelPoint, hit.polygon)).toBe(true);
    for (const other of main) {
      if (other.code === own.code) continue;
      expect([other.name, inside(other.labelPoint, hit.polygon)]).toEqual([other.name, false]);
    }
  });

  it('半徑換算到螢幕 ≥ 22pt：圓內的點，離自己代表點比離別人近的，全部在點擊區裡', () => {
    for (const hit of hits) {
      const own = byCode.get(hit.code) as TaiwanCountyGeom;
      let insideCount = 0;
      for (let ring = 1; ring <= 10; ring += 1) {
        for (let k = 0; k < 72; k += 1) {
          const a = (k * Math.PI) / 36;
          const p: Point = [own.labelPoint[0] + 0.98 * radius * (ring / 10) * Math.cos(a), own.labelPoint[1] + 0.98 * radius * (ring / 10) * Math.sin(a)];
          const dOwn = dist(p, own.labelPoint);
          const dOther = Math.min(...main.filter((o) => o.code !== own.code).map((o) => dist(p, o.labelPoint)));
          if (Math.abs(dOwn - dOther) < 0.5) continue;
          expect([own.name, p, inside(p, hit.polygon)]).toEqual([own.name, p, dOwn < dOther]);
          if (dOwn < dOther) insideCount += 1;
        }
      }
      // 至少一半的圓沒被切掉（嘉義市被嘉義縣、雲林縣切得最多）
      expect([own.name, insideCount >= 360]).toEqual([own.name, true]);
    }
  });

  it('嘉義縣的名稱中心不在嘉義市的點擊區（以前 320pt 寬點「嘉義縣」會進嘉義市）', () => {
    const chiayiCity = hits.find((h) => h.code === '10020');
    const chiayiCounty = byCode.get('10010') as TaiwanCountyGeom;
    expect(chiayiCounty.showLabel).toBe(true);
    expect(inside(chiayiCounty.labelPoint, chiayiCity?.polygon ?? [])).toBe(false);
  });

  it('寬度還沒量到時不畫', () => {
    expect(smallCountyHitAreas(geometry, SMALL_COUNTY_CODES, 0)).toEqual([]);
  });
});
