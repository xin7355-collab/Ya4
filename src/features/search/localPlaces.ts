/**
 * 本機搜尋縣市與鄉鎮市區（資料來自地圖資產，不經網路）。
 * 台/臺互通：兩邊都經過 normalizeZh（臺→台）。
 */
import { COUNTIES, getAllDistricts, getCounty } from '@/features/map/adminAreas';
import { matchRank, normalizeZh } from '@/lib/normalizeZh';
import type { SearchResult } from '@/types/domain';

interface IndexEntry {
  result: Omit<SearchResult, 'rank'>;
  keys: string[];
}

let countyIndex: IndexEntry[] | null = null;
let districtIndex: IndexEntry[] | null = null;

function getCountyIndex(): IndexEntry[] {
  if (!countyIndex) {
    countyIndex = COUNTIES.map((c) => ({
      result: {
        kind: 'county' as const,
        id: c.code,
        title: c.name,
        subtitle: `${c.districtCount} 個鄉鎮市區`,
        lng: c.centroid[0],
        lat: c.centroid[1],
      },
      keys: [c.name, c.shortName, c.nameEn].map(normalizeZh),
    }));
  }
  return countyIndex;
}

function getDistrictIndex(): IndexEntry[] {
  if (!districtIndex) {
    districtIndex = getAllDistricts().map((d) => ({
      result: {
        kind: 'district' as const,
        id: d.code,
        title: d.name,
        subtitle: d.countyName,
        lng: d.centroid[0],
        lat: d.centroid[1],
      },
      // 可用「東區」「臺中市東區」或「台中東區」找到
      keys: [
        d.name,
        `${d.countyName}${d.name}`,
        `${getCounty(d.countyCode)?.shortName ?? ''}${d.name}`,
        d.nameEn,
      ].map(normalizeZh),
    }));
  }
  return districtIndex;
}

function searchIndex(index: IndexEntry[], needle: string, limit: number): SearchResult[] {
  const out: SearchResult[] = [];
  for (const e of index) {
    let best = -1;
    for (const k of e.keys) {
      const r = matchRank(k, needle);
      if (r >= 0 && (best < 0 || r < best)) best = r;
    }
    if (best >= 0) out.push({ ...e.result, rank: best });
  }
  return out.sort((a, b) => a.rank - b.rank).slice(0, limit);
}

export interface LocalSearchResults {
  counties: SearchResult[];
  districts: SearchResult[];
}

export function searchLocalPlaces(q: string, limit = 8): LocalSearchResults {
  const needle = normalizeZh(q);
  if (!needle) return { counties: [], districts: [] };
  return {
    counties: searchIndex(getCountyIndex(), needle, limit),
    districts: searchIndex(getDistrictIndex(), needle, limit * 2),
  };
}
