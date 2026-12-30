/**
 * 收藏清單的最新狀態（APP_SPEC §4.7）：營業狀態、有沒有在招商、哪天截止、場地說明；一列寫什麼見 presentation.ts favoriteRowView。
 *
 * - 依收藏 id 批次讀 v_venue_cards（repository.venueStatuses：每批 50 個、一批一批送、經請求佇列）。
 *   收藏、取消收藏本身仍然不發任何請求（APP_SPEC §4.7 驗收）；只有收藏分頁在畫面上時才查（useIsFocused）。
 *   以前沒看焦點：收藏分頁打開過就一直掛在背景，在場地頁按收藏時它跟著重畫、馬上查一次（e2e favorites.spec.ts 抓到）。
 * - 只有新增了還沒查過的收藏才重查（venueStatusQueryIds）：移除收藏不重查——每移除一個就多一次請求，
 *   離線時剛查到的標示還會跟著消失。
 * - 不持久化（'venue-statuses' 不在白名單）：每次開 App 重查；查不到就不標，不會把「沒查到」說成已下架。
 * - 有幾個沒讀到（failed > 0）時資料立刻算過期，畫面的「重新讀取」或下次打開收藏分頁就會重查；
 *   不自動重試（斷線時自動重試只會一直失敗）。
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useIsFocused } from 'expo-router';
import { useState } from 'react';

import { venueKeys } from '@/features/venues/hooks';
import { venueStatusQueryIds } from '@/lib/venueStatus';
import { getVenueRepository } from '@/services/repositories';

/** 全部讀到時 5 分鐘內不重查（與全域 staleTime 相同） */
const STATUS_STALE_MS = 5 * 60 * 1000;

export function useFavoriteStatuses(ids: readonly string[]) {
  // 收藏分頁不在畫面上（切到別的分頁、或場地頁蓋在上面）就不查；回到收藏分頁時，新加的或過期的才查
  const focused = useIsFocused();
  const [queryIds, setQueryIds] = useState<readonly string[]>(() => venueStatusQueryIds(ids, null));
  const next = venueStatusQueryIds(ids, queryIds);
  // 依 props 調整 state（React 文件「Storing information from previous renders」）：只有不同時才 set，
  // React 會直接用新值重畫，不會多跑一次 effect；next 只在新增收藏時才是新的陣列，不會一直重畫
  if (next !== queryIds) setQueryIds(next);

  const query = useQuery({
    queryKey: venueKeys.statuses(next),
    queryFn: ({ signal }) => getVenueRepository().venueStatuses(next, { signal }),
    enabled: focused && next.length > 0,
    // 新增收藏換了 key：重查期間先沿用上一次的標示，不讓整排標示閃掉
    placeholderData: keepPreviousData,
    staleTime: (q) => (q.state.data && q.state.data.failed > 0 ? 0 : STATUS_STALE_MS),
    retry: false,
  });

  // 只有非預期的錯誤才會到 isError（repository 把每批失敗算進 failed、不丟錯）：當成全部沒讀到
  const failed = query.data ? query.data.failed : query.isError ? next.length : 0;
  return {
    lookup: query.data,
    failed,
    isFetching: query.isFetching,
    refetch: query.refetch,
  };
}
