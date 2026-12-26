/**
 * 攤位營業項目 hooks（ADR-0020；TanStack Query）。
 *
 * query key 第一段（持久化白名單見 src/services/query/queryClient.ts）：
 *   'venue-stall-lists'：場地頁的攤位清單（公開資料，持久化：跟著場地頁一起離線可看）
 *   'stall-search'：「我要賣什麼」的查詢（含使用者打的字，不持久化）
 */
import { keepPreviousData, queryOptions, useQuery } from '@tanstack/react-query';

import { isUuid } from '@/lib/analyticsInstallId';
import type { StallQuery } from '@/lib/stallSearch';
import { persistedQueryOptions } from '@/services/query/queryClient';
import { getVenueRepository } from '@/services/repositories';
import type { StallSearchResult } from '@/types/domain';

/**
 * 查詢結果連同「查的是什麼」：換字或換縣市時畫面先留著上一次的結果（keepPreviousData），
 * 摘要要寫上一次查的字與縣市，不能拿輸入框裡的新字去講舊結果。
 */
export interface StallSearchAnswer {
  text: string;
  countyCode: string | null;
  result: StallSearchResult;
}

export const stallKeys = {
  /** venueId 是 uuid（getVenue 回傳的 id） */
  venueLists: (venueId: string) => ['venue-stall-lists', venueId.toLowerCase()] as const,
  /**
   * 用正規化後的字當 key：「台式香腸」「臺式香腸 」「ｑ地瓜球」「Q地瓜球」結果一樣（DB 也是比正規化後的字），共用一份快取，
   * 改寫法不重送。縣市 null＝全國。
   */
  search: (norm: string, countyCode: string | null) => ['stall-search', norm, countyCode ?? ''] as const,
};

/**
 * 場地頁「攤位營業項目」。id 可以直接給網址上的代碼：是 uuid 就查（和場地資料同時送，不必等場地回來）；
 * 分享連結的 short_id 不查（伺服器只收 uuid），場地資料回來、換成 uuid 後才查。
 */
export function useVenueStallLists(id: string | undefined) {
  return useQuery({
    queryKey: stallKeys.venueLists(id ?? ''),
    queryFn: ({ signal }) => getVenueRepository().getVenueStallLists(id as string, { signal }),
    enabled: isUuid(id),
    ...persistedQueryOptions,
  });
}

/**
 * 「我要賣什麼」的查詢設定（拆出來讓 Jest 直接檢查 key 與送出的參數）。
 * 只有 parseStallQuery 判斷可以送（kind 'ok'）才查：空白、只有標點、太長的字不送（DB 會回 PT400）。
 * 換字或換縣市時保留上一次的結果（keepPreviousData），畫面用 isPlaceholderData 標示「更新中」。
 */
export function stallSearchQueryOptions(query: StallQuery, countyCode: string | null) {
  const ok = query.kind === 'ok' ? query : null;
  return queryOptions({
    queryKey: stallKeys.search(ok?.norm ?? '', countyCode),
    queryFn: async ({ signal }): Promise<StallSearchAnswer> => {
      const text = ok?.text ?? '';
      return { text, countyCode, result: await getVenueRepository().searchStallItems(text, { signal, countyCode }) };
    },
    enabled: ok !== null,
    placeholderData: keepPreviousData,
    staleTime: 60 * 1000,
  });
}

export function useStallSearch(query: StallQuery, countyCode: string | null) {
  return useQuery(stallSearchQueryOptions(query, countyCode));
}
