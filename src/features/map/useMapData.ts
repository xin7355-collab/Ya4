/**
 * 地圖標記與底部資訊卡的資料 hooks（TanStack Query；只用既有 repository 方法，不新增 RPC）。
 *
 * - useCountySessionRows：縣市各區的件數（含各時段）← v_district_venue_totals＋v_district_venue_counts。
 *   query key 與縣市頁 useDistrictCounts 相同（venueKeys.districtCounts），兩頁共用快取、不重複查。
 * - useMapVenues：縣市圖的場地標記 ← find_venues（countyCode＋時段，含合法性未查證，與件數 view 的範圍一致）。
 *   每頁 50 筆（find_venues 上限），自動往下載到 MAX_MAP_MARKERS 為止；不持久化（'map-venues' 不在白名單）。
 * - useCountyTopVenues：首頁縣市卡片的前 3 個場地 ← find_venues limit 3。
 *
 * 所有請求都經 repository（Supabase 版內部走 requestQueue，全域併發 2；切換條件時舊請求被取消）。
 */
import { keepPreviousData, useInfiniteQuery, useQueries, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';

import { venueKeys } from '@/features/venues/hooks';
import { FIND_MAX_LIMIT, normalizeFindFilters, type NormalizedFindFilters } from '@/lib/findVenues';
import { getVenueRepository } from '@/services/repositories';
import type { DistrictVenueCount, FoundVenue, SessionType } from '@/types/domain';

/** 縣市圖最多畫幾個場地標記（與鄉鎮市區頁、找攤位地圖模式的 MAX_MARKERS（src/lib/bboxPins.ts）同級；超過時提示改用清單） */
export const MAX_MAP_MARKERS = 150;
/** 首頁縣市卡片列出的場地數 */
export const TOP_VENUES = 3;

export const mapKeys = {
  venues: (filters: NormalizedFindFilters) => ['map-venues', filters] as const,
  top: (filters: NormalizedFindFilters) => ['map-top-venues', filters] as const,
};

/**
 * 多個縣市的各區件數 → { [countyCode]: rows | undefined（還沒回來或失敗） }。
 * enabled = false 時不發請求（例如首頁「全部」不需要分時段件數）。
 */
export function useCountySessionRows(countyCodes: readonly string[], enabled: boolean) {
  const combined = useQueries({
    queries: countyCodes.map((code) => ({
      queryKey: venueKeys.districtCounts(code),
      queryFn: ({ signal }: { signal: AbortSignal }) => getVenueRepository().countsByDistrict(code, { signal }),
      enabled,
    })),
    // combine 的結果經結構共享（內容沒變就是同一個物件），下面的 useMemo 才不會每次 render 都重算
    combine: combineRows,
  });
  const key = countyCodes.join(',');
  const rowsByCounty = useMemo(() => {
    const m: Record<string, readonly DistrictVenueCount[] | undefined> = {};
    key.split(',').forEach((code, i) => {
      if (code) m[code] = combined.data[i];
    });
    return m;
  }, [key, combined.data]);
  return {
    rowsByCounty,
    isPending: enabled && combined.pending,
    isError: combined.error,
    refetch: combined.refetch,
  };
}

function combineRows(results: UseQueryResult<DistrictVenueCount[]>[]) {
  return {
    data: results.map((r) => r.data),
    pending: results.some((r) => r.isPending),
    error: results.some((r) => r.isError),
    refetch: () => results.forEach((r) => void r.refetch()),
  };
}

function mapFilters(countyCode: string | undefined, sessionTypes: readonly SessionType[] | null): NormalizedFindFilters {
  return normalizeFindFilters({
    countyCode: countyCode ?? null,
    sessionTypes: sessionTypes ? [...sessionTypes] : null,
    // 標記與件數 view 的範圍要一致：件數包含合法性未查證的場地，標記也要（卡片上有「合法性未查證」徽章）
    includeUnknownLegal: true,
  });
}

/** 縣市圖的場地標記（自動載到 MAX_MAP_MARKERS 為止） */
export function useMapVenues(countyCode: string | undefined, sessionTypes: readonly SessionType[] | null) {
  const filters = useMemo(() => mapFilters(countyCode, sessionTypes), [countyCode, sessionTypes]);
  const query = useInfiniteQuery({
    queryKey: mapKeys.venues(filters),
    queryFn: ({ pageParam, signal }) =>
      getVenueRepository().findVenues(filters, { limit: FIND_MAX_LIMIT, offset: pageParam }, { signal }),
    initialPageParam: 0,
    getNextPageParam: (last: FoundVenue[], pages: FoundVenue[][]) =>
      last.length < FIND_MAX_LIMIT || pages.length * FIND_MAX_LIMIT >= MAX_MAP_MARKERS
        ? undefined
        : pages.length * FIND_MAX_LIMIT,
    enabled: Boolean(countyCode),
    placeholderData: keepPreviousData,
  });
  const { hasNextPage, isFetchingNextPage, fetchNextPage, isPlaceholderData, isError } = query;
  useEffect(() => {
    // 一次只載下一頁（不並行），載完再判斷要不要繼續；切換條件時 key 改變，舊的不會再往下載。
    // 失敗了就停（isError）：下一頁一失敗 isFetchingNextPage 變回 false，不擋的話馬上又載，
    // 離線時請求立刻失敗（ADR-0016 不重試）就變成無限迴圈打 API。恢復連線時 refetchOnReconnect 從第一頁重抓，成功後再往下載
    if (hasNextPage && !isFetchingNextPage && !isPlaceholderData && !isError) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, isPlaceholderData, isError, fetchNextPage]);
  const all = useMemo(() => query.data?.pages.flat() ?? [], [query.data]);
  const venues = useMemo(() => all.slice(0, MAX_MAP_MARKERS), [all]);
  return {
    ...query,
    venues,
    /** 還有沒畫出來的場地（超過上限）：畫面提示改用清單 */
    truncated: all.length > MAX_MAP_MARKERS || (!hasNextPage && all.length >= MAX_MAP_MARKERS),
    /** 還在往下載（標記尚未完整）；失敗停下來時不算（不然一直顯示「載入中」，失敗交給網路橫幅說明） */
    loadingMore: (Boolean(hasNextPage) && !isError) || isFetchingNextPage,
  };
}

/** 首頁縣市卡片：該縣市（＋時段）的前 3 個場地（find_venues 的預設排序：名稱） */
export function useCountyTopVenues(countyCode: string | null, sessionTypes: readonly SessionType[] | null) {
  const filters = useMemo(() => mapFilters(countyCode ?? undefined, sessionTypes), [countyCode, sessionTypes]);
  return useQuery({
    queryKey: mapKeys.top(filters),
    queryFn: ({ signal }) => getVenueRepository().findVenues(filters, { limit: TOP_VENUES, offset: 0 }, { signal }),
    enabled: Boolean(countyCode),
  });
}
