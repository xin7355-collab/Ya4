/**
 * UI 狀態（不持久化）：首頁區域篩選、區域頁清單/地圖模式。
 */
import { create } from 'zustand';

import type { RegionKey } from '@/types/domain';

export type DistrictViewMode = 'list' | 'map';

interface UiState {
  region: RegionKey | null;
  setRegion: (r: RegionKey | null) => void;
  districtViewMode: DistrictViewMode;
  setDistrictViewMode: (m: DistrictViewMode) => void;
}

export const useUiStore = create<UiState>()((set) => ({
  region: null,
  setRegion: (region) => set({ region }),
  districtViewMode: 'list',
  setDistrictViewMode: (districtViewMode) => set({ districtViewMode }),
}));
