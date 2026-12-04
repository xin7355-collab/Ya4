/**
 * 畫面頂端的連線橫幅要說什麼（DESIGN §5.10、APP_SPEC §3.4、ADR-0016）。純函式，畫面元件在
 * src/components/common/NetworkBanner.tsx。
 *
 * - 離線：「目前離線，顯示上次儲存的資料（更新於 今天 14:20）」。畫面上沒有資料（還沒載入、或這頁本來就不用網路）
 *   時改說「目前離線，連上網路後會自動更新」，不說「顯示上次儲存的資料」。
 * - 有網路但重新整理失敗、手上有舊資料：「資料暫時無法更新，顯示上次儲存的資料」；限流時「操作太頻繁，請稍後再試」
 *   （不放重試，避免越按越久）。
 * - 有網路、沒有失敗：不顯示。完全沒有資料的失敗交給全頁的錯誤畫面（ErrorState），不在這裡重複。
 *   失敗過、正在重讀的也不顯示（重讀成功就沒事，失敗了再出現）。
 */
import { RATE_LIMIT_MESSAGE, classifyApiError } from './apiError';
import { addDays, toTaipei } from './datetime';

/** TanStack Query 的查詢結果裡用到的欄位（useQuery、useInfiniteQuery 的結果都符合） */
export interface BannerQuery {
  status: 'pending' | 'error' | 'success';
  /** 'fetching'＝正在讀（失敗過的查詢重新讀的時候，status 還是 'error'） */
  fetchStatus: 'fetching' | 'paused' | 'idle';
  /** 資料最後一次成功更新的時間（毫秒）；0＝還沒有資料 */
  dataUpdatedAt: number;
  error: unknown;
}

export type NetworkBannerModel =
  /** updatedAt：畫面上各份資料裡最舊的那一份；畫面上沒有資料時是 null */
  | { kind: 'offline'; updatedAt: number | null }
  | { kind: 'stale'; rateLimited: boolean };

export const OFFLINE_NO_DATA_TEXT = '目前離線，連上網路後會自動更新';
export const STALE_TEXT = '資料暫時無法更新，顯示上次儲存的資料';
/** 按了「重試」還是離線時，橫幅多加的一行（不然按了看起來像沒反應） */
export const STILL_OFFLINE_TEXT = '還是沒有連上網路';

/** 全頁的離線狀態（沒有任何資料可以顯示時，ErrorState 用） */
export const OFFLINE_EMPTY_TITLE = '目前離線';
export const OFFLINE_EMPTY_MESSAGE = '這裡還沒有存過資料，連上網路後會自動載入。';
/** 搜尋頁「場地」區離線時（縣市與鄉鎮市區是本機資料，照常可搜） */
export const SEARCH_OFFLINE_TEXT = '目前離線，場地要連上網路才能搜尋';

const hasData = (q: BannerQuery) => q.dataUpdatedAt > 0;

/**
 * 按「重試」時要重新讀的查詢：讀過的（成功或失敗）才重讀。
 * 還在 pending 的不是正在讀（不用再送一次），就是還沒啟用（例如搜尋框是空的）——對它 refetch 會無視 enabled，
 * 拿空的條件去打 API。
 */
export function shouldRefetchOnRetry(q: BannerQuery): boolean {
  return q.status !== 'pending';
}

export function networkBannerModel(online: boolean, queries: readonly BannerQuery[]): NetworkBannerModel | null {
  const withData = queries.filter(hasData);
  if (!online) {
    // 多份資料取最舊的：寧可說得舊一點，不要讓人以為整頁都是剛更新的
    const updatedAt = withData.length > 0 ? Math.min(...withData.map((q) => q.dataUpdatedAt)) : null;
    return { kind: 'offline', updatedAt };
  }
  // 正在重讀的不算失敗：恢復連線時失敗過的查詢會自動重抓，重抓的那一下不該先閃一次「資料暫時無法更新」
  const failed = withData.filter(
    (q) => q.status === 'error' && q.fetchStatus !== 'fetching' && classifyApiError(q.error) !== 'aborted',
  );
  if (failed.length === 0) return null;
  return { kind: 'stale', rateLimited: failed.some((q) => classifyApiError(q.error) === 'rate_limited') };
}

/**
 * 資料更新時間（台灣時間）：今天 14:20／昨天 21:05／12/3 09:00（同一年）／2025/12/3（不同年只寫日期）。
 */
export function formatUpdatedAt(updatedAtMs: number, now: Date): string {
  const at = toTaipei(new Date(updatedAtMs));
  const today = toTaipei(now);
  if (!at || !today) return '';
  if (at.date === today.date) return `今天 ${at.time}`;
  if (at.date === addDays(today.date, -1)) return `昨天 ${at.time}`;
  const [y, m, d] = at.date.split('-').map(Number);
  if (at.date.slice(0, 4) === today.date.slice(0, 4)) return `${m}/${d} ${at.time}`;
  return `${y}/${m}/${d}`;
}

export function networkBannerText(model: NetworkBannerModel, now: Date): string {
  if (model.kind === 'offline') {
    return model.updatedAt === null
      ? OFFLINE_NO_DATA_TEXT
      : `目前離線，顯示上次儲存的資料（更新於 ${formatUpdatedAt(model.updatedAt, now)}）`;
  }
  return model.rateLimited ? RATE_LIMIT_MESSAGE : STALE_TEXT;
}

/** 限流時不放「重試」：DESIGN §5.10「不自動重試」，手動狂按一樣會被擋 */
export function bannerShowsRetry(model: NetworkBannerModel): boolean {
  return !(model.kind === 'stale' && model.rateLimited);
}

/** 全頁錯誤要不要改成「目前離線」：連不上伺服器、而且這支手機現在確實離線 */
export function isOfflineError(error: unknown, online: boolean): boolean {
  return !online && classifyApiError(error) === 'network';
}
