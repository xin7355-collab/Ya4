/**
 * 搜尋拆解比對用的縣市與鄉鎮市區名稱（伺服器的 search_venues 讀資料庫的 counties／districts，這裡是手機上的同一份）：
 * 示意資料模式拿來搜尋；正式版拿來判斷結果列要不要寫「又稱「…」」（aliasHint.ts）。
 * 來源：地圖資產（名稱、簡稱與 seed 01 相同）＋縣市舊名（COUNTY_ALIASES，與 seed 02 相同）。
 * 縣市另外加「全名去掉市／縣」（countyStem：新竹、嘉義的簡稱就是全名；migration 20261213000001 同一條規則），
 * 只拿全名算、舊名不去字（臺北縣→臺北 會把「台北…」誤拆到新北市）。
 * 第一次呼叫時才載入各縣市圖檔（getAllDistricts，與縣市／鄉鎮搜尋共用快取）。
 */
import { COUNTY_ALIASES } from '@/constants/countyAliases';
import { COUNTIES, getAllDistricts } from '@/features/map/adminAreas';
import { countyStem, type SearchPlaces } from '@/lib/venueSearch';

let cache: SearchPlaces | null = null;

function countyNames(c: { code: string; name: string; shortName: string }): string[] {
  const names = [c.name, c.shortName, countyStem(c.name), ...(COUNTY_ALIASES[c.code] ?? [])];
  // 去重：多數縣市去字後就是簡稱（宜蘭縣→宜蘭），重複的名稱只會產生一樣的拆法
  return [...new Set(names.filter((n): n is string => n !== null && n !== ''))];
}

export function getVenueSearchPlaces(): SearchPlaces {
  cache ??= {
    counties: COUNTIES.map((c) => ({ code: c.code, names: countyNames(c), sort: c.sort })),
    districts: getAllDistricts().map((d) => ({ code: d.code, countyCode: d.countyCode, name: d.name })),
  };
  return cache;
}
