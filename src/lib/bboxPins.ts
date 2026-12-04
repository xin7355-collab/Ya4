/**
 * 「地圖模式」的場地標記（鄉鎮市區頁 APP_SPEC §4.3、找攤位的地圖模式）。畫面元件（VenueMap.native／web）
 * 與 hook（useVenuesInBBox）只負責接線，規則都在這裡（有 jest 測試）。
 *
 * - 畫面上限 150 個：react-native-maps 沒有內建群聚，標記太多手機會卡（ADR-0007）。超過的只畫前 150 個，
 *   並提示放大地圖；查詢本身的上限 300 在 repository（clampBBoxLimit）。
 * - 地圖範圍查詢失敗（只有鄉鎮市區頁會查範圍）：保留上一次成功的標記，提示「無法更新地圖範圍」＋重試。
 *   不這樣做的話，換了查詢鍵又失敗時 TanStack 的 data 是 undefined（佔位資料只在載入中才有），
 *   範圍外的標記會突然全部消失，看起來像「這附近沒有場地」。
 */

/** 地圖上同時最多畫幾個標記 */
export const MAX_MARKERS = 150;

/** 地圖範圍查詢失敗時的提示（APP_SPEC §4.3 錯誤狀態） */
export const MAP_UPDATE_FAILED_TEXT = '無法更新地圖範圍';

/** 只畫前 max 個；hidden＝沒畫出來的個數（> 0 時提示放大地圖） */
export function capMarkers<T>(pins: readonly T[], max: number = MAX_MARKERS): { shown: readonly T[]; hidden: number } {
  if (pins.length <= max) return { shown: pins, hidden: 0 };
  return { shown: pins.slice(0, max), hidden: pins.length - max };
}

/** 查詢結果裡用得到的欄位（useQuery 的結果直接傳進來） */
export interface BBoxPinsQuery<T> {
  data: readonly T[] | undefined;
  isSuccess: boolean;
  isPlaceholderData: boolean;
  isError: boolean;
  isFetching: boolean;
}

/**
 * 下一個「上一次成功的標記」：這次查詢真的成功（不是沿用前一個範圍的佔位資料）才換，否則留著原本的。
 * 回傳同一個參考代表不用更新（hook 用 !== 判斷要不要 setState，避免無限重繪）。
 */
export function nextLastGoodPins<T>(
  query: BBoxPinsQuery<T>,
  lastGood: readonly T[] | undefined,
): readonly T[] | undefined {
  if (query.isSuccess && !query.isPlaceholderData && query.data !== undefined) return query.data;
  return lastGood;
}

const NO_PINS: readonly never[] = [];

/**
 * 地圖要畫的標記與要不要提示失敗：
 * - pins：查詢手上的資料（含載入中沿用前一個範圍的佔位資料）；沒有就用上一次成功的；都沒有是空陣列。
 * - updateFailed：查詢失敗而且沒有在重試中（按了重試、正在查的時候先收起提示，失敗了再出現）。
 */
export function bboxPinsView<T>(
  query: BBoxPinsQuery<T>,
  lastGood: readonly T[] | undefined,
): { pins: readonly T[]; updateFailed: boolean } {
  return {
    pins: query.data ?? lastGood ?? NO_PINS,
    updateFailed: query.isError && !query.isFetching,
  };
}
