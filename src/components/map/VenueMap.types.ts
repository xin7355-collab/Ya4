import type { BBox, VenuePin } from '@/types/domain';

export interface VenueMapProps {
  venues: readonly VenuePin[];
  /** 初始中心（沒有場地時用鄉鎮市區中心） */
  center: { lng: number; lat: number };
  height: number;
  /** 使用者移動地圖後（已 debounce 400ms）回報可視範圍，用來查詢 venues_in_bbox */
  onBBoxChange?: (bbox: BBox) => void;
  onSelectVenue: (id: string) => void;
}

/** 畫面上最多同時顯示的標記數（react-native-maps 無內建 clustering） */
export const MAX_MARKERS = 150;
/** 地圖移動停止後多久才查詢 */
export const REGION_DEBOUNCE_MS = 400;
