import { describe, expect, it, jest } from '@jest/globals';

import { COUNTY_CODES, loadCountyMap, taiwanMap } from '@/assets/maps';
import {
  BBOX_TOLERANCE_DEG,
  isProjectableLngLat,
  pickProjectionGroup,
  projectMercator,
  projectToMap,
} from '@/lib/mapProjection';
import { pathBBox, padBox } from '@/lib/svgPath';
import type { CountyMapAsset, MapProjectionGroup } from '@/types/map';

/**
 * 投影：App 端純函式 vs. 產生器當下用 d3 geoMercator 算出的座標（fixtures/projection_cases.json，npm run map:build 產生）。
 * 對照的是「地圖資產裡四捨五入過的 scale／translate」＋本檔公式，所以同時驗證了資產參數與公式。
 */
// 讀測試資料檔：與 feeShared.test.ts 相同，不載入 @types/node，只宣告用到的最小介面
declare const __dirname: string;
const { readFileSync } = jest.requireActual<{ readFileSync(path: string, encoding: 'utf8'): string }>('node:fs');
const join = (...parts: string[]) => parts.join('/');

interface ProjectionCase {
  asset: string;
  group: string;
  label: string;
  code: string | null;
  lng: number;
  lat: number;
  x: number;
  y: number;
}
const fixture = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'projection_cases.json'), 'utf8')) as {
  d3Geo: string;
  tolerance: number;
  cases: ProjectionCase[];
};

const TOLERANCE = 0.05;

function assetOf(name: string): { projections: MapProjectionGroup[] } {
  if (name === 'taiwan') return taiwanMap;
  const a = loadCountyMap(name);
  if (!a) throw new Error(`找不到縣市圖 ${name}`);
  return a;
}

describe('投影驗證案例（d3 產生）', () => {
  it('案例檔有內容、容許誤差與本測試一致', () => {
    expect(fixture.cases.length).toBeGreaterThanOrEqual(30);
    expect(fixture.tolerance).toBe(TOLERANCE);
    expect(fixture.d3Geo).toMatch(/^3\./);
    // 全台主圖、三個插圖框、試點縣市、金門的烏坵插圖都要有案例
    const groups = new Set(fixture.cases.map((c) => `${c.asset}/${c.group}`));
    for (const g of ['taiwan/main', 'taiwan/matsu', 'taiwan/kinmen', 'taiwan/wuqiu', '66000/main', '09020/main', '09020/wuqiu']) {
      expect(groups.has(g)).toBe(true);
    }
  });

  it.each(fixture.cases.map((c) => [`${c.asset}/${c.group}/${c.label}`, c] as const))(
    '%s：指定群組的公式結果與 d3 相差 ≤ 0.05',
    (_name, c) => {
      const group = assetOf(c.asset).projections.find((g) => g.id === c.group);
      expect(group).toBeDefined();
      const p = projectMercator(group as MapProjectionGroup, c.lng, c.lat);
      expect(p).not.toBeNull();
      const [x, y] = p as [number, number];
      expect(Math.abs(x - c.x)).toBeLessThanOrEqual(TOLERANCE);
      expect(Math.abs(y - c.y)).toBeLessThanOrEqual(TOLERANCE);
    },
  );

  it.each(fixture.cases.filter((c) => c.code).map((c) => [`${c.asset}/${c.label}`, c] as const))(
    '%s：只給代碼與座標，自動挑到同一個群組',
    (_name, c) => {
      const group = pickProjectionGroup(assetOf(c.asset).projections, c.lng, c.lat, c.code);
      expect(group?.id).toBe(c.group);
      const p = projectToMap(assetOf(c.asset), c.lng, c.lat, c.code);
      expect(Math.abs((p as [number, number])[0] - c.x)).toBeLessThanOrEqual(TOLERANCE);
      expect(Math.abs((p as [number, number])[1] - c.y)).toBeLessThanOrEqual(TOLERANCE);
    },
  );
});

describe('地圖資產的投影參數（schemaVersion 2）', () => {
  it('全台圖：主圖＋馬祖、金門、烏坵插圖框，插圖框 id 與 insets 一致', () => {
    expect(taiwanMap.schemaVersion).toBe(2);
    expect(taiwanMap.projections.map((g) => g.id).sort()).toEqual(['kinmen', 'main', 'matsu', 'wuqiu']);
    expect(taiwanMap.insets.map((i) => i.id).sort()).toEqual(['kinmen', 'matsu', 'wuqiu']);
    for (const inset of taiwanMap.insets) {
      expect(taiwanMap.projections.find((g) => g.id === inset.id)?.codes).toEqual([inset.countyCode]);
    }
    // 主圖不含金門、馬祖；其他 20 縣市都在主圖
    const main = taiwanMap.projections.find((g) => g.id === 'main') as MapProjectionGroup;
    expect(main.codes).toHaveLength(20);
    expect(main.codes).not.toContain('09020');
    expect(main.codes).not.toContain('09007');
  });

  it.each(COUNTY_CODES.map((c) => [c]))('縣市圖 %s：每個鄉鎮市區恰好屬於一個投影群組', (code) => {
    const asset = loadCountyMap(code) as CountyMapAsset;
    expect(asset.schemaVersion).toBe(2);
    const all = asset.projections.flatMap((g) => g.codes).sort();
    expect(all).toEqual(asset.districts.map((d) => d.code).sort());
    expect(asset.projections.map((g) => g.id)).toEqual(code === '09020' ? ['main', 'wuqiu'] : ['main']);
    for (const g of asset.projections) {
      expect(Number.isFinite(g.scale) && g.scale > 0).toBe(true);
      expect(g.translate.every(Number.isFinite)).toBe(true);
    }
  });

  it('全台圖：每個縣市的代表點（centroid）投影後落在該縣市 SVG 形狀的外框內', () => {
    for (const c of taiwanMap.counties) {
      const p = projectToMap(taiwanMap, c.centroid[0], c.centroid[1], c.code);
      expect(p).not.toBeNull();
      const box = padBox(pathBBox(c.d), 2);
      const [x, y] = p as [number, number];
      expect({ code: c.code, inside: x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height }).toEqual({
        code: c.code,
        inside: true,
      });
    }
  });

  it('縣市圖：全台 368 個鄉鎮市區的代表點投影後都落在該區 SVG 形狀的外框內', () => {
    let checked = 0;
    const misses: string[] = [];
    for (const code of COUNTY_CODES) {
      const asset = loadCountyMap(code) as CountyMapAsset;
      for (const d of asset.districts) {
        const p = projectToMap(asset, d.centroid[0], d.centroid[1], d.code);
        const box = padBox(pathBBox(d.d), 2);
        checked += 1;
        if (!p || p[0] < box.x || p[0] > box.x + box.width || p[1] < box.y || p[1] > box.y + box.height) {
          misses.push(`${d.code}${d.name}`);
        }
      }
    }
    expect(checked).toBe(368);
    expect(misses).toEqual([]);
  });
});

describe('pickProjectionGroup', () => {
  const kinmen = { lng: 118.3186, lat: 24.4321 }; // 金城鎮
  const wuqiu = { lng: 119.4596, lat: 24.9883 }; // 烏坵鄉
  const taichung = { lng: 120.6982, lat: 24.1381 };

  it('沒有代碼：烏坵落在本島主圖的外框範圍（含容許誤差）內，仍要挑到範圍較小的烏坵插圖框', () => {
    const main = taiwanMap.projections.find((g) => g.id === 'main') as MapProjectionGroup;
    const [w, s, e, n] = main.bbox;
    const t = BBOX_TOLERANCE_DEG;
    expect(wuqiu.lng >= w - t && wuqiu.lng <= e + t && wuqiu.lat >= s - t && wuqiu.lat <= n + t).toBe(true);
    expect(pickProjectionGroup(taiwanMap.projections, wuqiu.lng, wuqiu.lat)?.id).toBe('wuqiu');
  });

  it('同一縣市代碼對到兩組（金門＋烏坵）：依座標範圍分辨', () => {
    expect(pickProjectionGroup(taiwanMap.projections, kinmen.lng, kinmen.lat, '09020')?.id).toBe('kinmen');
    expect(pickProjectionGroup(taiwanMap.projections, wuqiu.lng, wuqiu.lat, '09020')?.id).toBe('wuqiu');
  });

  it('有代碼時以代碼為準：簡化邊界外一點點的海岸座標仍歸到該縣市的群組', () => {
    // 金門縣東北方海上（在金門插圖範圍外 0.05 度），代碼是 09020 → 取最近的金門群組，而不是主圖
    expect(pickProjectionGroup(taiwanMap.projections, 118.53, 24.6, '09020')?.id).toBe('kinmen');
    expect(pickProjectionGroup(taiwanMap.projections, taichung.lng, taichung.lat, '66000')?.id).toBe('main');
  });

  it('不在這張圖上的座標回傳 null；不知道的代碼退回依範圍挑', () => {
    expect(pickProjectionGroup(taiwanMap.projections, 139.69, 35.69)).toBeNull(); // 東京
    expect(projectToMap(taiwanMap, 139.69, 35.69)).toBeNull();
    expect(pickProjectionGroup(taiwanMap.projections, taichung.lng, taichung.lat, '99999')?.id).toBe('main');
    // 縣市圖：臺中市的圖上畫不到高雄的點
    const tc = loadCountyMap('66000') as CountyMapAsset;
    expect(projectToMap(tc, 120.3014, 22.6273)).toBeNull();
    expect(projectToMap(tc, taichung.lng, taichung.lat)).not.toBeNull();
  });

  it('範圍邊界的容許誤差', () => {
    const g: MapProjectionGroup = { id: 'x', scale: 1, translate: [0, 0], bbox: [120, 24, 121, 25], codes: [] };
    expect(pickProjectionGroup([g], 121 + BBOX_TOLERANCE_DEG * 0.9, 24.5)?.id).toBe('x');
    expect(pickProjectionGroup([g], 121 + BBOX_TOLERANCE_DEG * 1.1, 24.5)).toBeNull();
    expect(pickProjectionGroup([], 120.5, 24.5)).toBeNull();
  });
});

describe('projectMercator 邊界情況', () => {
  const params = { scale: 1000, translate: [10, 20] as [number, number] };

  it('原點：λ=0、φ=0 → translate', () => {
    const [x, y] = projectMercator(params, 0, 0) as [number, number];
    expect(x).toBe(10);
    expect(y).toBeCloseTo(20, 9);
  });

  it('北半球 y 變小（SVG 往上），東經 x 變大', () => {
    const [x, y] = projectMercator(params, 1, 1) as [number, number];
    expect(x).toBeGreaterThan(10);
    expect(y).toBeLessThan(20);
  });

  it('無效座標回傳 null（NaN、Infinity、超過 ±85 度緯度、超過 ±180 經度）', () => {
    for (const [lng, lat] of [
      [Number.NaN, 24],
      [120, Number.NaN],
      [Number.POSITIVE_INFINITY, 24],
      [120, 85.0001],
      [120, -89],
      [180.5, 24],
    ]) {
      expect(projectMercator(params, lng, lat)).toBeNull();
    }
    expect(isProjectableLngLat(120, 85)).toBe(true);
    expect(isProjectableLngLat(-180, -85)).toBe(true);
  });
});
