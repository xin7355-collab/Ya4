/**
 * 「我的 → 資料模式」的「最後成功更新」（APP_SPEC §4.9）：這支手機最後一次成功讀到場地資料是什麼時候。
 * 純函式（jest：__tests__/lastDataUpdate.test.ts）；接上 TanStack Query 快取的部分在 src/features/profile/useLastDataUpdate.ts。
 *
 * - 只算公開資料的查詢。管理員查詢由呼叫端排除：那是另一份資料，登出就清掉，不能讓「剛登入管理員」看起來像場地資料剛更新。
 * - 取**最新**的那一份：這裡回答「多久以前還讀得到資料」。離線橫幅的「更新於」取最舊，說的是「畫面上的資料有多舊」，兩者不同。
 * - 從手機讀回的快取保留當初的時間（持久化會一起存 dataUpdatedAt），重開 App 不會變成「剛剛」。
 * - 沒有讀過任何資料（第一次打開就先到「我的」、清除快取後還沒重讀）說「還沒有」，不留白、也不說成「未知」。
 * - 開 App 時還在從手機讀出上次的快取（restoring）：這時快取是空的，說「還沒有」是錯的，改說「讀取中」。
 */
import { formatUpdatedAt } from './networkBanner';

/** 快取裡一份查詢用到的欄位（TanStack Query 的 Query 取 queryKey 與 state.dataUpdatedAt） */
export interface CachedQuerySummary {
  queryKey: readonly unknown[];
  /** 最後一次成功拿到資料的時間（毫秒）；0＝這份查詢還沒有資料 */
  dataUpdatedAt: number;
}

export const LAST_UPDATE_NONE_TEXT = '最後成功更新：還沒有讀過場地資料';
export const LAST_UPDATE_RESTORING_TEXT = '最後成功更新：讀取中…';

/** 最新一份公開資料的更新時間（毫秒）；沒有任何資料時是 null */
export function lastDataUpdateAt(
  queries: readonly CachedQuerySummary[],
  isExcluded: (queryKey: readonly unknown[]) => boolean,
): number | null {
  let latest = 0;
  for (const q of queries) {
    // NaN、負數、0 都當成沒有資料（比較式對 NaN 一律是 false）
    if (!isExcluded(q.queryKey) && q.dataUpdatedAt > latest) latest = q.dataUpdatedAt;
  }
  return latest > 0 ? latest : null;
}

/**
 * 「最後成功更新：今天 14:20」；時間格式與離線橫幅的「更新於」相同（formatUpdatedAt）。
 * restoring：還在從手機讀出上次的快取（讀完前不知道有沒有資料）。
 */
export function lastDataUpdateText(updatedAt: number | null, now: Date, restoring: boolean): string {
  if (updatedAt !== null) return `最後成功更新：${formatUpdatedAt(updatedAt, now)}`;
  if (restoring) return LAST_UPDATE_RESTORING_TEXT;
  return LAST_UPDATE_NONE_TEXT;
}

