/**
 * 目前有沒有網路（ADR-0016）。讀 TanStack Query 的 onlineManager：
 * 橫幅、全頁「目前離線」與查詢的重試規則看的是同一個狀態，不會一邊說離線、一邊還在重試。
 * 連線狀態由 src/services/network 的 startNetworkMonitoring 交給 onlineManager（App 啟動時開始）。
 */
import { onlineManager } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';

const isOnline = () => onlineManager.isOnline();

export function useIsOnline(): boolean {
  return useSyncExternalStore(onlineManager.subscribe, isOnline, isOnline);
}
