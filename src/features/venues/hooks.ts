/**
 * 場地資料 hooks（TanStack Query）。伺服器資料一律走這裡，不放 Zustand。
 * queryFn 會把 AbortSignal 傳進 repository：查詢鍵改變或畫面離開時，舊請求被取消。
 *
 * query key 第一段決定能否持久化（ADR-0006 §2，白名單見 queryClient.ts）：
 *   持久化：'venue'、'district-venues'、'county-counts'、'find-venues'（且 meta.persist）
 *   不持久化：'venue-search'（搜尋字）、'nearby'／有座標的 'find-venues'（位置）、'bbox'、
 *            'district-counts'、'recent-fees'、'venue-statuses'（收藏的狀態：每次開 App 重查，離線就不標）
 */
import { infiniteQueryOptions, keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { FIND_PAGE_SIZE, normalizeFindFilters, type NormalizedFindFilters } from '@/lib/findVenues';
import { BBOX_MAX_LIMIT, quantizeBBox, roundLngLat } from '@/lib/geo';
import { clampSearchQuery } from '@/lib/searchQuery';
import { persistedQueryOptions } from '@/services/query/queryClient';
import { getVenueRepository } from '@/services/repositories';
import type { BBox, DistrictVenueCount, FindVenuesFilters, FoundVenue, SessionType } from '@/types/domain';

export const venueKeys = {
  countyCounts: () => ['county-counts'] as const,
  districtCounts: (countyCode: string) => ['district-counts', countyCode] as const,
  byDistrict: (districtCode: string, sessionType?: SessionType) =>
    ['district-venues', districtCode, sessionType ?? 'all'] as const,
  detail: (id: string) => ['venue', id] as const,
  search: (q: string, countyCode?: string) => ['venue-search', q, countyCode ?? ''] as const,
  /** 座標已四捨五入到小數 3 位 */
  nearby: (lng: number, lat: number, radiusM: number) => ['nearby', lng, lat, radiusM] as const,
  /** bbox 已量化到小數 2 位 */
  bbox: (bbox: BBox, sessionTypes?: SessionType[]) =>
    ['bbox', bbox.minLng, bbox.minLat, bbox.maxLng, bbox.maxLat, (sessionTypes ?? []).join(',')] as const,
  recentFees: (limit: number) => ['recent-fees', limit] as const,
  find: (filters: NormalizedFindFilters) => ['find-venues', filters] as const,
  /** 收藏清單批次查狀態；ids 已排序、轉小寫（venueStatusQueryIds） */
  statuses: (ids: readonly string[]) => ['venue-statuses', ids.join(',')] as const,
};

/** 各縣市場地數 → { [countyCode]: count } */
export function useCountyCounts() {
  const query = useQuery({
    queryKey: venueKeys.countyCounts(),
    queryFn: ({ signal }) => getVenueRepository().countsByCounty({ signal }),
    ...persistedQueryOptions,
  });
  const counts = useMemo(() => {
    const m: Record<string, number> = {};
    for (const r of query.data ?? []) m[r.countyCode] = r.venueCount;
    return m;
  }, [query.data]);
  return { ...query, counts };
}

export function useDistrictCounts(countyCode: string | undefined) {
  const query = useQuery({
    queryKey: venueKeys.districtCounts(countyCode ?? ''),
    queryFn: ({ signal }) => getVenueRepository().countsByDistrict(countyCode as string, { signal }),
    enabled: Boolean(countyCode),
  });
  const byDistrict = useMemo(() => {
    const m: Record<string, DistrictVenueCount> = {};
    for (const r of query.data ?? []) m[r.districtCode] = r;
    return m;
  }, [query.data]);
  return { ...query, byDistrict };
}

export function useDistrictVenues(districtCode: string | undefined, sessionType?: SessionType) {
  return useQuery({
    queryKey: venueKeys.byDistrict(districtCode ?? '', sessionType),
    queryFn: ({ signal }) =>
      getVenueRepository().listByDistrict(districtCode as string, sessionType, { signal }),
    enabled: Boolean(districtCode),
    placeholderData: keepPreviousData,
    ...persistedQueryOptions,
  });
}

export function useVenue(id: string | undefined) {
  return useQuery({
    queryKey: venueKeys.detail(id ?? ''),
    queryFn: ({ signal }) => getVenueRepository().getVenue(id as string, { signal }),
    enabled: Boolean(id),
    ...persistedQueryOptions,
  });
}

/** 場地搜尋：q 先去空白並截到 100 字（與 repository、DB 上限一致），query key 也用截過的字 */
export function useVenueSearch(q: string, opts?: { countyCode?: string; limit?: number }) {
  const trimmed = clampSearchQuery(q);
  return useQuery({
    queryKey: venueKeys.search(trimmed, opts?.countyCode),
    queryFn: ({ signal }) =>
      getVenueRepository().search(trimmed, { signal, countyCode: opts?.countyCode, limit: opts?.limit }),
    enabled: trimmed.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 60 * 1000,
  });
}

/** 附近場地。座標在這裡（以及 repository）四捨五入到小數 3 位；不持久化 */
export function useNearbyVenues(coords: { lng: number; lat: number } | null, radiusM = 5000) {
  const rounded = coords ? roundLngLat(coords) : null;
  return useQuery({
    queryKey: rounded ? venueKeys.nearby(rounded.lng, rounded.lat, radiusM) : ['nearby', 'none'],
    queryFn: ({ signal }) =>
      getVenueRepository().nearby(rounded!.lng, rounded!.lat, radiusM, { signal, limit: 20 }),
    enabled: rounded !== null,
  });
}

/**
 * 地圖範圍內的場地。bbox 由地圖 onRegionChangeComplete（已 debounce 400ms）提供，
 * 這裡再量化到小數 2 位當 query key 與查詢範圍（往外取整，涵蓋可視範圍）；
 * 同一時間只有一個 bbox 查詢（查詢鍵改變時舊請求被取消；Supabase repository 另有 latest-only 保護）。
 */
export function useVenuesInBBox(bbox: BBox | null, sessionTypes?: SessionType[]) {
  const q = bbox ? quantizeBBox(bbox) : null;
  return useQuery({
    queryKey: q ? venueKeys.bbox(q, sessionTypes) : ['bbox', 'none'],
    queryFn: ({ signal }) => getVenueRepository().inBBox(q as BBox, { signal, sessionTypes, limit: BBOX_MAX_LIMIT }),
    enabled: q !== null,
    placeholderData: keepPreviousData,
  });
}

export function useRecentFeePlans(limit = 5) {
  return useQuery({
    queryKey: venueKeys.recentFees(limit),
    queryFn: ({ signal }) => getVenueRepository().recentFeePlans(limit, { signal }),
  });
}

/**
 * 找攤位的查詢選項（useFindVenues 用；拆出來讓 Jest 直接用 InfiniteQueryObserver 驗證，
 * src/features/venues/__tests__/findQuery.test.ts）。
 * - queryFn 一定要把 signal 交給 repository：換條件時 TanStack 取消舊查詢（舊查詢沒人看了），
 *   signal 沒傳下去的話舊請求照樣跑完，同時會有好幾個找攤位請求在排隊（APP_SPEC §4.5「同一時間只有 1 個請求」）
 * - 有座標的查詢不持久化（避免把使用者位置寫進手機快取）；其他條件持久化 7 天
 */
export function findVenuesQueryOptions(normalized: NormalizedFindFilters) {
  const persist = normalized.near === null;
  return infiniteQueryOptions({
    queryKey: venueKeys.find(normalized),
    queryFn: ({ pageParam, signal }) =>
      getVenueRepository().findVenues(normalized, { limit: FIND_PAGE_SIZE, offset: pageParam }, { signal }),
    initialPageParam: 0,
    getNextPageParam: (last: FoundVenue[], pages: FoundVenue[][]) =>
      last.length < FIND_PAGE_SIZE ? undefined : pages.length * FIND_PAGE_SIZE,
    placeholderData: keepPreviousData,
    ...(persist ? persistedQueryOptions : {}),
  });
}

/**
 * 找攤位（find_venues），每頁 20 筆，捲到底再載下一頁。
 * - 篩選條件先正規化（排序、去重、座標 3 位小數），相同條件共用快取
 * - 換條件時取消舊請求；清單與地圖共用同一份結果
 */
export function useFindVenues(filters: FindVenuesFilters) {
  const normalized = useMemo(() => normalizeFindFilters(filters), [filters]);
  const query = useInfiniteQuery(findVenuesQueryOptions(normalized));
  const venues = useMemo(() => query.data?.pages.flat() ?? [], [query.data]);
  return { ...query, venues, filters: normalized };
}
