/**
 * 這一區沒有場地（或沒有選的那一類）時，離這一區最近的場地。
 * 用 Mock 的 findVenues 跑真的條件：規則和 SQL find_venues 共用案例驗過（fixtures/find_cases.json）。
 */
import { describe, expect, it } from '@jest/globals';

import { DISTRICT_TILE_TYPES, tileOfSession } from '@/constants/kinds';
import { getAllDistricts, getDistrict } from '@/features/map/adminAreas';
import { haversineMeters } from '@/lib/geo';
import {
  NEAREST_LIMIT,
  NEAREST_RADIUS_KM,
  nearestEmptyText,
  nearestFilters,
  nearestTitle,
} from '@/lib/nearestVenues';
import { MockVenueRepository } from '@/services/repositories/mock';

const repo = new MockVenueRepository();
const nearestOf = (center: [number, number], tile: Parameters<typeof nearestFilters>[1] = null) =>
  repo.findVenues(nearestFilters(center, tile), { limit: NEAREST_LIMIT });

const XINSHE = getDistrict('66000200')!; // 臺中市新社區：示意資料一個場地都沒有
const LANYU = getDistrict('10014160')!; // 臺東縣蘭嶼鄉：30 公里內是海

describe('離這一區最近的場地', () => {
  it('起點是那一區的中心、30 公里內、合法性未查證的也列', () => {
    expect(nearestFilters([120.5, 24.1], null)).toEqual({
      near: { lng: 120.5, lat: 24.1 },
      radiusKm: 30,
      sessionTypes: null,
      includeUnknownLegal: true,
    });
    expect(nearestFilters([120.5, 24.1], 'night_market').sessionTypes).toEqual(['night_market']);
    expect(nearestFilters([120.5, 24.1], 'other').sessionTypes).toEqual([
      'weekend_fair',
      'temple_fair',
      'daytime_market',
      'other',
    ]);
  });

  it('沒有場地的區：近的在前、都在範圍裡、最多 5 個', async () => {
    const rows = await nearestOf(XINSHE.centroid);
    expect(rows).toHaveLength(NEAREST_LIMIT);
    const distances = rows.map((r) => r.distanceM!);
    expect(distances).toEqual([...distances].sort((a, b) => a - b));
    expect(Math.max(...distances)).toBeLessThanOrEqual(NEAREST_RADIUS_KM * 1000);
    // 真的是最近的：沒列出來的都比最後一個遠
    const all = await repo.findVenues({ includeUnknownLegal: true }, { limit: 50 });
    const [lng, lat] = XINSHE.centroid;
    const nearest = all
      .map((v) => ({ id: v.id, d: haversineMeters(lng, lat, v.lng, v.lat) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, NEAREST_LIMIT);
    expect(rows.map((r) => r.id)).toEqual(nearest.map((v) => v.id));
  });

  it.each(DISTRICT_TILE_TYPES)('選了分類 %s：只列那一類', async (tile) => {
    const rows = await nearestOf(XINSHE.centroid, tile);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r.sessionTypes.map(tileOfSession)).toContain(tile);
  });

  it('離島 30 公里內沒有場地：回空的，不列要搭船才到得了的', async () => {
    expect(await nearestOf(LANYU.centroid)).toEqual([]);
  });

  it('全國每一區的中心都在台灣的經緯度裡（地圖資料的順序是 [經度, 緯度]，寫反會找到別的地方）', () => {
    for (const d of getAllDistricts()) {
      const { near } = nearestFilters(d.centroid, null);
      expect(near!.lng).toBeGreaterThan(118);
      expect(near!.lng).toBeLessThan(123);
      expect(near!.lat).toBeGreaterThan(21);
      expect(near!.lat).toBeLessThan(27);
    }
  });

  it('標題與「也沒有」的說法', () => {
    expect(nearestTitle(null)).toBe('離這裡最近的場地');
    expect(DISTRICT_TILE_TYPES.map(nearestTitle)).toEqual([
      '離這裡最近的早市',
      '離這裡最近的黃昏市場',
      '離這裡最近的夜市',
      '離這裡最近的其他場地',
    ]);
    expect(nearestEmptyText(null)).toBe('30 公里內也沒有收錄場地。');
    expect(nearestEmptyText('night_market')).toBe('30 公里內也沒有收錄夜市。');
  });
});
