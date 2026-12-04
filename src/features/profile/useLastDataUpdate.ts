/**
 * 「我的 → 資料模式」的「最後成功更新」文字（APP_SPEC §4.9；規則與測試在 src/lib/lastDataUpdate.ts）。
 *
 * - 跟著 TanStack Query 的快取變：在「我的」按「清除快取」、或其他分頁在背景讀完資料，文字當下就換。
 *   訂閱方式與 TanStack 自己的 useIsFetching 相同（快取事件經 notifyManager 批次通知，不會在別的元件 render 中途更新）。
 * - 快照回傳數字（不是陣列）：useSyncExternalStore 用 Object.is 比較，快取每有事件就重算也不會多畫一次。
 * - 「今天／昨天」用共用時鐘（ADR-0015），畫面開著過了午夜也會換。
 */
import { notifyManager, useIsRestoring, useQueryClient } from '@tanstack/react-query';
import { useCallback, useSyncExternalStore } from 'react';

import { useClock } from '@/hooks/useClock';
import { lastDataUpdateAt, lastDataUpdateText } from '@/lib/lastDataUpdate';
import { STAFF_QUERY_ROOT } from '@/services/query/queryClient';

/** 管理員查詢不算場地資料的更新（另一份資料，登出就清掉） */
const isStaffQuery = (queryKey: readonly unknown[]) => queryKey[0] === STAFF_QUERY_ROOT;

export function useLastDataUpdateText(): string {
  const cache = useQueryClient().getQueryCache();
  const subscribe = useCallback(
    (onStoreChange: () => void) => cache.subscribe(notifyManager.batchCalls(onStoreChange)),
    [cache],
  );
  const read = useCallback(
    () =>
      lastDataUpdateAt(
        cache.getAll().map((q) => ({ queryKey: q.queryKey, dataUpdatedAt: q.state.dataUpdatedAt })),
        isStaffQuery,
      ),
    [cache],
  );
  const updatedAt = useSyncExternalStore(subscribe, read, read);
  const restoring = useIsRestoring();
  const now = useClock('minute');
  return lastDataUpdateText(updatedAt, now, restoring);
}
