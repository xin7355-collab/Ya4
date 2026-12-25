/**
 * 搜尋字的前端防護（與 DB search_venues／search_places 一致）。
 *
 * DB 會以 22023 拒絕超過 100 字的 q；前端先去頭尾空白、截到 100 個字元再送，
 * 使用者貼上一大段文字也不會收到錯誤。字數以 Unicode code point 計
 * （與 PostgreSQL char_length 相同），不會把 emoji 等代理對切成半個字。
 */

/** search_venues（與 search_places）接受的最大字數 */
export const SEARCH_QUERY_MAX_CHARS = 100;

/**
 * 搜尋場地最多幾筆（search_venues 的 p_limit 上限；DB 夾在 1–50）。拿到這麼多筆就可能還有沒列出來的，
 * 畫面不能寫「全部」：以前只要 20 筆，搜「夜市」寫「顯示全部 20 個場地」，其實有一百多個，而且列出來的全在臺北市。
 */
export const SEARCH_VENUE_LIMIT = 50;

/** 字數（code point），與 PostgreSQL char_length 相同 */
export function charLength(s: string): number {
  return Array.from(s).length;
}

/** 去頭尾空白並截到 100 個字元；截斷後尾端若是空白也一併去掉 */
export function clampSearchQuery(q: string | null | undefined): string {
  const trimmed = (q ?? '').trim();
  const chars = Array.from(trimmed);
  if (chars.length <= SEARCH_QUERY_MAX_CHARS) return trimmed;
  return chars.slice(0, SEARCH_QUERY_MAX_CHARS).join('').trim();
}

/** 輸入是否超過上限（畫面提示「超過的部分不會搜尋」用） */
export function isSearchQueryTooLong(q: string | null | undefined): boolean {
  return charLength((q ?? '').trim()) > SEARCH_QUERY_MAX_CHARS;
}

/** 「找不到」標題裡最多顯示幾個字（超過的用「…」；關鍵字本身仍照 100 字搜尋） */
export const SEARCH_EMPTY_TITLE_MAX_CHARS = 20;

/**
 * 搜尋沒有結果時的標題：「找不到「關鍵字」」（APP_SPEC §4.6 空狀態）。
 * 關鍵字是使用者輸入，畫面以純文字顯示；太長時只顯示前 20 字＋「…」，
 * 免得貼上一大段文字時標題佔掉半個畫面、把下方的建議與連結擠出去。以 code point 計，不切半個 emoji。
 */
export function searchEmptyTitle(q: string | null | undefined): string {
  const chars = Array.from(clampSearchQuery(q));
  const shown =
    chars.length > SEARCH_EMPTY_TITLE_MAX_CHARS ? `${chars.slice(0, SEARCH_EMPTY_TITLE_MAX_CHARS).join('').trimEnd()}…` : chars.join('');
  return `找不到「${shown}」`;
}
