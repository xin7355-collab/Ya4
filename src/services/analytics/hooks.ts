/**
 * 埋點的 React hooks（ADR-0008 §2 各事件「什麼時候送」）：
 * - useAnalyticsLifecycle：根 layout 用；啟動時送 app_open，AppState 進背景送出、回前景再送 app_open
 * - useAnalyticsSettings：「我的 → 本機資料」的開關與重設 ID
 * - useTrackVenueViewed：場地資料成功顯示（含離線快取）時送；同一場地 30 分鐘內只送一次（追蹤器去重）
 * - useTrackFindFilterApplied：找攤位「新的篩選組合」第一頁結果回來時送；翻頁不送；同一組合 60 秒內不重送
 */
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import {
  FIND_MAX_FIRST_PAGE,
  buildFindFilterProps,
  findFilterKey,
  type FindUiFiltersLike,
  type VenueViewSource,
} from '@/lib/analyticsEvents';
import { FIND_PAGE_SIZE } from '@/lib/findVenues';

import { getAnalytics } from './index';

export function useAnalyticsLifecycle(): void {
  useEffect(() => {
    const a = getAnalytics();
    void a.start();
    const sub = AppState.addEventListener('change', (s) => a.appStateChanged(s));
    return () => sub.remove();
  }, []);
}

export function useAnalyticsSettings() {
  const a = getAnalytics();
  const enabled = useSyncExternalStore(a.subscribeSettings, () => a.enabled, () => a.enabled);
  return {
    enabled,
    /** 這個環境會不會真的送出（示意資料模式、開發中不會） */
    sending: a.canSend,
    setEnabled: (v: boolean) => a.setEnabled(v),
    resetId: () => a.resetInstallId(),
  };
}

/** venueId 要用場地的 uuid（路由參數可能是 short_id）；還沒有資料時傳 undefined */
export function useTrackVenueViewed(venueId: string | undefined, source: VenueViewSource): void {
  useEffect(() => {
    if (!venueId) return;
    getAnalytics().track({ event: 'venue_viewed', props: { venue_id: venueId, source } });
  }, [venueId, source]);
}

/**
 * @param ui 畫面上的篩選狀態（Zustand）
 * @param firstPage 目前條件的第一頁結果；還沒回來或是上一組條件的暫時資料（placeholder）時傳 undefined
 */
export function useTrackFindFilterApplied(ui: FindUiFiltersLike, firstPage: readonly unknown[] | undefined): void {
  const props = useMemo(() => buildFindFilterProps(ui), [ui]);
  const key = props ? findFilterKey(props) : null;
  const lastKey = useRef<string | null>(null);
  useEffect(() => {
    if (!props || !key || !firstPage) return;
    // 同一組合只在「第一頁回來」時送一次；背景重新整理、翻頁都不再送
    if (lastKey.current === key) return;
    lastKey.current = key;
    getAnalytics().track({
      event: 'find_filter_applied',
      props: {
        filters: props,
        result_count_first_page: Math.min(firstPage.length, FIND_MAX_FIRST_PAGE),
        // 第一頁滿 20 筆＝還有下一頁（與 useFindVenues 的 getNextPageParam 同一條規則）
        has_more: firstPage.length >= FIND_PAGE_SIZE,
      },
    });
  }, [props, key, firstPage]);
}
