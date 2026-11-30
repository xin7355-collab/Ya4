/**
 * 行政區查詢（資料來自 assets/maps，唯讀）。
 * 縣市 5 碼、鄉鎮市區 8 碼；鄉鎮市區代碼前 5 碼即所屬縣市代碼。
 */
import { COUNTY_CODES, loadCountyMap, taiwanMap } from '@/assets/maps';
import type { RegionKey } from '@/types/domain';
import type { CountyMapAsset, CountyMapDistrict, TaiwanMapCounty } from '@/types/map';

const countyByCode = new Map<string, TaiwanMapCounty>(taiwanMap.counties.map((c) => [c.code, c]));

/** 依 sort 排序的縣市清單 */
export const COUNTIES: readonly TaiwanMapCounty[] = [...taiwanMap.counties].sort((a, b) => a.sort - b.sort);

export function getCounty(code: string | null | undefined): TaiwanMapCounty | null {
  if (!code) return null;
  return countyByCode.get(code) ?? null;
}

export function countiesInRegion(region: RegionKey): TaiwanMapCounty[] {
  return COUNTIES.filter((c) => c.region === region);
}

const countyMapCache = new Map<string, CountyMapAsset | null>();

/** 延遲載入某縣市的鄉鎮市區圖（快取） */
export function getCountyMap(countyCode: string): CountyMapAsset | null {
  if (!countyMapCache.has(countyCode)) countyMapCache.set(countyCode, loadCountyMap(countyCode));
  return countyMapCache.get(countyCode) ?? null;
}

export function countyCodeOfDistrict(districtCode: string): string {
  return districtCode.slice(0, 5);
}

export interface DistrictInfo extends CountyMapDistrict {
  countyCode: string;
  countyName: string;
}

export function getDistrict(districtCode: string | null | undefined): DistrictInfo | null {
  if (!districtCode || !/^\d{8}$/.test(districtCode)) return null;
  const countyCode = countyCodeOfDistrict(districtCode);
  const map = getCountyMap(countyCode);
  const d = map?.districts.find((x) => x.code === districtCode);
  if (!map || !d) return null;
  return { ...d, countyCode, countyName: map.name };
}

let allDistrictsCache: DistrictInfo[] | null = null;

/** 全台 368 個鄉鎮市區（第一次呼叫時才載入各縣市圖檔，供搜尋使用） */
export function getAllDistricts(): DistrictInfo[] {
  if (!allDistrictsCache) {
    allDistrictsCache = COUNTY_CODES.flatMap((code) => {
      const map = getCountyMap(code);
      if (!map) return [];
      return map.districts.map((d) => ({ ...d, countyCode: code, countyName: map.name }));
    });
  }
  return allDistrictsCache;
}
