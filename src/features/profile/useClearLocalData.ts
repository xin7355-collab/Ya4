/**
 * 「我的 → 本機資料」的清除快取、清除收藏（APP_SPEC §4.9）：給畫面用的狀態與動作。
 * 文字與「能不能按」在 src/lib/localData.ts（純函式、有測試）；清除快取的順序在 clearQueryCache（有測試）；
 * 這裡只把 TanStack Query、持久化快取、收藏 store 接起來。動作一律回傳結果文字、不丟錯（畫面不必再包 try）。
 */
import { useIsRestoring, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

import {
  clearCacheResult,
  clearCacheView,
  clearFavoritesResult,
  clearFavoritesView,
  type ActionResult,
  type ClearActionView,
} from '@/lib/localData';
import { clearQueryCache, queryPersister } from '@/services/query/queryClient';
import { useFavoritesStore } from '@/store/favorites';

export interface ClearAction {
  view: ClearActionView;
  run: () => Promise<ActionResult>;
}

export function useClearCache(): ClearAction {
  const client = useQueryClient();
  // 開 App 時還在從手機讀出上次的快取：這時候清，讀完會把舊資料放回記憶體並再寫回手機
  const restoring = useIsRestoring();
  const run = useCallback(async (): Promise<ActionResult> => {
    try {
      await clearQueryCache(client, queryPersister);
      return clearCacheResult(true);
    } catch (e) {
      console.warn('[profile] 清除快取失敗：', e instanceof Error ? e.message : e);
      return clearCacheResult(false);
    }
  }, [client]);
  return { view: clearCacheView(restoring), run };
}

export function useClearFavorites(): ClearAction {
  const status = useFavoritesStore((s) => s.status);
  const count = useFavoritesStore((s) => s.items.length);
  const run = useCallback(async (): Promise<ActionResult> => {
    const store = useFavoritesStore.getState();
    const before = store.items.length;
    const ok = await store.clear();
    if (ok) return clearFavoritesResult(true, before);
    const reason = useFavoritesStore.getState().notice;
    // 原因已經寫在這一列下面：收掉收藏的全域訊息，免得切到「收藏」分頁又跳出一次「沒有存成功」。
    // 只收掉跟單一場地無關的（清除失敗、讀取中、讀取失敗）；某個場地的收藏寫入失敗要留給那個畫面顯示
    if (reason && reason.venueId === undefined) useFavoritesStore.getState().dismissNotice();
    return clearFavoritesResult(false, before, reason?.kind);
  }, []);
  return { view: clearFavoritesView(status, count), run };
}
