/**
 * 找攤位的篩選狀態（Zustand，不持久化）：切換分頁後保留，重開 App 重設（APP_SPEC §4.5）。
 * 記錄設定順序，「放寬條件」清除最後設定的那一個。
 */
import { create } from 'zustand';

import {
  DEFAULT_FIND_FILTERS,
  RECRUITING_UI_FILTERS,
  isFilterActive,
  type FindFilterKey,
  type FindUiFilters,
} from '@/features/find/filters';

export type FindViewMode = 'list' | 'map';

interface FindState {
  filters: FindUiFilters;
  /** 已設定條件的先後順序（最後一個＝最近設定） */
  order: FindFilterKey[];
  viewMode: FindViewMode;
  setFilter: <K extends FindFilterKey>(key: K, value: FindUiFilters[K]) => void;
  clearFilter: (key: FindFilterKey) => void;
  clearAll: () => void;
  /** 放寬條件：清除最近設定的一個條件 */
  relax: () => void;
  /**
   * 首頁「招商中 N 處」：只留「只看招商中」、用清單列。之前選過的縣市、星期要清掉，
   * 不然按進去的筆數和首頁寫的對不上（選過沒有招商的縣市會是 0 筆）
   */
  showRecruiting: () => void;
  setViewMode: (m: FindViewMode) => void;
}

export function applyFilter<K extends FindFilterKey>(
  state: Pick<FindState, 'filters' | 'order'>,
  key: K,
  value: FindUiFilters[K],
): Pick<FindState, 'filters' | 'order'> {
  const filters = { ...state.filters, [key]: value };
  const order = state.order.filter((k) => k !== key);
  if (isFilterActive(filters, key)) order.push(key);
  return { filters, order };
}

export const useFindStore = create<FindState>()((set) => ({
  filters: DEFAULT_FIND_FILTERS,
  order: [],
  viewMode: 'list',
  setFilter: (key, value) => set((s) => applyFilter(s, key, value)),
  clearFilter: (key) => set((s) => applyFilter(s, key, DEFAULT_FIND_FILTERS[key])),
  clearAll: () => set({ filters: DEFAULT_FIND_FILTERS, order: [] }),
  relax: () =>
    set((s) => {
      const last = s.order[s.order.length - 1];
      return last ? applyFilter(s, last, DEFAULT_FIND_FILTERS[last]) : s;
    }),
  showRecruiting: () => set({ filters: RECRUITING_UI_FILTERS, order: ['recruitingOnly'], viewMode: 'list' }),
  setViewMode: (viewMode) => set({ viewMode }),
}));
