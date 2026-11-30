/**
 * 搜尋字的前端防護（與 DB search_places 一致）。
 *
 * DB 會以 22023 拒絕超過 100 字的 q；前端先去頭尾空白、截到 100 個字元再送，
 * 使用者貼上一大段文字也不會收到錯誤。字數以 Unicode code point 計
 * （與 PostgreSQL char_length 相同），不會把 emoji 等代理對切成半個字。
 */

/** search_places 接受的最大字數 */
export const SEARCH_QUERY_MAX_CHARS = 100;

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
