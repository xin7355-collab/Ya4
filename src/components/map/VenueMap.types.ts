import type { BBox, VenuePin } from '@/types/domain';

export interface VenueMapProps {
  venues: readonly VenuePin[];
  /** 初始中心（沒有場地時用鄉鎮市區中心） */
  center: { lng: number; lat: number };
  height: number;
  /** 使用者移動地圖後（已 debounce 400ms）回報可視範圍，用來查詢 venues_in_bbox */
  onBBoxChange?: (bbox: BBox) => void;
  onSelectVenue: (id: string) => void;
  /**
   * 地圖範圍查詢失敗（APP_SPEC §4.3）：標記維持上一次的，地圖上提示「無法更新地圖範圍」＋重試。
   * 只有可以拖動的原生地圖會用到；網頁版不回報範圍、不查 bbox，不會失敗。
   */
  updateFailed?: boolean;
  onRetryUpdate?: () => void;
}

/** 地圖移動停止後多久才查詢（標記上限 MAX_MARKERS 在 src/lib/bboxPins.ts） */
export const REGION_DEBOUNCE_MS = 400;
