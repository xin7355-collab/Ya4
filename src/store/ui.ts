/**
 * UI 狀態（不持久化）：首頁區域篩選（地圖）、首頁清單看哪個縣市、區域頁清單/地圖模式。
 */
import { create } from 'zustand';

import type { RegionKey } from '@/types/domain';

export type DistrictViewMode = 'list' | 'map';

interface UiState {
  region: RegionKey | null;
  setRegion: (r: RegionKey | null) => void;
  /** 首頁清單只看哪個縣市（5 碼）；null＝全台。切到地圖再切回來還在 */
  homeListCounty: string | null;
  setHomeListCounty: (code: string | null) => void;
  districtViewMode: DistrictViewMode;
  setDistrictViewMode: (m: DistrictViewMode) => void;
}

export const useUiStore = create<UiState>()((set) => ({
  region: null,
  setRegion: (region) => set({ region }),
  homeListCounty: null,
  setHomeListCounty: (homeListCounty) => set({ homeListCounty }),
  districtViewMode: 'list',
  setDistrictViewMode: (districtViewMode) => set({ districtViewMode }),
}));
