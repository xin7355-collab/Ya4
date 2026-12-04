/**
 * 搜尋結果分組顯示（APP_SPEC §4.6）：縣市／鄉鎮市區／場地三組，每組先顯示 5 筆＋「顯示全部 N 個…」。
 *
 * 為什麼每組都要收：搜「台中」會命中 1 個縣市、29 區、十幾個場地。以前只有鄉鎮市區收合（先 6 筆），
 * 場地一次全列；縣市搜「縣」「市」也是一次十幾列，iPhone SE 打開鍵盤後要捲很久才看得到下一組。
 * 按鈕文字寫出總數與種類（不是只寫「看更多」）：VoiceOver 單獨念到按鈕時也知道會展開什麼。
 */

/** 每組先顯示幾筆 */
export const SEARCH_GROUP_PREVIEW = 5;

export type SearchGroupKey = 'county' | 'district' | 'venue';

/** 組標題與「顯示全部」的量詞 */
export const SEARCH_GROUPS: Readonly<Record<SearchGroupKey, { title: string; unit: string }>> = {
  county: { title: '縣市', unit: '個縣市' },
  district: { title: '鄉鎮市區', unit: '個鄉鎮市區' },
  venue: { title: '場地', unit: '個場地' },
};

export interface GroupPreview<T> {
  /** 要畫出來的列 */
  shown: T[];
  /** 「顯示全部 N 個…」按鈕文字；不需要按鈕時為 null */
  showAllLabel: string | null;
}

/**
 * 一組要顯示哪些列：展開了、或總數不超過 limit 就全部顯示；否則顯示前 limit 筆＋「顯示全部」。
 * 只多 1 筆也收（規格是「先顯示 5 筆」）；limit 不合理（≤ 0、NaN）時用預設 5，不會變成一筆都不顯示。
 */
export function previewGroup<T>(
  rows: readonly T[],
  key: SearchGroupKey,
  expanded: boolean,
  limit: number = SEARCH_GROUP_PREVIEW,
): GroupPreview<T> {
  const n = Number.isFinite(limit) && limit >= 1 ? Math.floor(limit) : SEARCH_GROUP_PREVIEW;
  if (expanded || rows.length <= n) return { shown: [...rows], showAllLabel: null };
  return { shown: rows.slice(0, n), showAllLabel: `顯示全部 ${rows.length} ${SEARCH_GROUPS[key].unit}` };
}

/** 三組都收合（換關鍵字時回到這個狀態） */
export const COLLAPSED_GROUPS: Readonly<Record<SearchGroupKey, boolean>> = { county: false, district: false, venue: false };
