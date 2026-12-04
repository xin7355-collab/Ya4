/**
 * 地圖資產的代表點（labelPoint，scripts/map/build-map-assets.mjs 產生）：
 * 名稱、縣市標記、小縣市放大點擊區都以它為中心，所以一定要落在自己的範圍裡、不能落在別人身上。
 * 以前代表點用重心：新北市的落在臺北市、嘉義縣的緊貼嘉義市（名稱整個蓋住嘉義市）、
 * 臺中市大甲區的落在大安區——名稱畫在別人身上，點名稱也進錯地方。現在用「離邊界最遠的內部點」。
 */

import { describe, expect, it } from '@jest/globals';

import { COUNTY_CODES, loadCountyMap, taiwanMap } from '@/assets/maps';
import type { SvgPoint } from '@/types/map';

type Ring = SvgPoint[];

/** d3 產生的 path（絕對座標 M/L/Z）拆成環 */
function rings(d: string): Ring[] {
  return d
    .split('M')
    .slice(1)
    .map((part) =>
      part
        .replace(/Z/g, '')
        .split('L')
        .map((pt) => pt.split(',').map(Number) as SvgPoint),
    )
    .filter((ring) => ring.length >= 3);
}

/** even-odd：外環、洞（嘉義市是嘉義縣的洞、臺北市是新北市的洞）、離島一起算 */
function insideRings(p: SvgPoint, rs: readonly Ring[]): boolean {
  let result = false;
  for (const r of rs) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i, i += 1) {
      const [xi, yi] = r[i];
      const [xj, yj] = r[j];
      if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) result = !result;
    }
  }
  return result;
}

/** 回傳「代表點落在哪些形狀裡」 */
function owners(p: SvgPoint, shapes: readonly { name: string; rings: Ring[] }[]): string[] {
  return shapes.filter((s) => insideRings(p, s.rings)).map((s) => s.name);
}

describe('全台圖的縣市代表點', () => {
  const counties = taiwanMap.counties.map((c) => ({ ...c, rings: rings(c.d) }));

  it('22 個縣市都拆得出形狀', () => {
    expect(counties).toHaveLength(22);
    for (const c of counties) expect([c.name, c.rings.length > 0]).toEqual([c.name, true]);
  });

  it.each(counties.map((c) => [c.name, c] as const))('%s：只落在自己的範圍裡', (_n, c) => {
    expect(owners(c.labelPoint, counties)).toEqual([c.name]);
  });
});

describe.each([...COUNTY_CODES])('縣市圖 %s 的鄉鎮市區代表點', (code) => {
  const asset = loadCountyMap(code);
  const districts = (asset?.districts ?? []).map((d) => ({ ...d, rings: rings(d.d) }));

  it('每一區都只落在自己的範圍裡', () => {
    expect(districts.length).toBeGreaterThan(0);
    const wrong = districts
      .map((d) => ({ name: d.name, owners: owners(d.labelPoint, districts) }))
      .filter((r) => r.owners.length !== 1 || r.owners[0] !== r.name);
    expect(wrong).toEqual([]);
  });
});
