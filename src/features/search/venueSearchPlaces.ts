/**
 * 搜尋拆解比對用的縣市與鄉鎮市區名稱（示意資料模式；伺服器的 search_venues 讀資料庫的 counties／districts）。
 * 來源：地圖資產（名稱、簡稱與 seed 01 相同）＋縣市舊名（COUNTY_ALIASES，與 seed 02 相同）。
 * 第一次呼叫時才載入各縣市圖檔（getAllDistricts，與縣市／鄉鎮搜尋共用快取）。
 */
import { COUNTY_ALIASES } from '@/constants/countyAliases';
import { COUNTIES, getAllDistricts } from '@/features/map/adminAreas';
import type { SearchPlaces } from '@/lib/venueSearch';

let cache: SearchPlaces | null = null;

export function getVenueSearchPlaces(): SearchPlaces {
  cache ??= {
    counties: COUNTIES.map((c) => ({ code: c.code, names: [c.name, c.shortName, ...(COUNTY_ALIASES[c.code] ?? [])], sort: c.sort })),
    districts: getAllDistricts().map((d) => ({ code: d.code, countyCode: d.countyCode, name: d.name })),
  };
  return cache;
}
