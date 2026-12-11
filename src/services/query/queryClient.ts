/**
 * TanStack Query 設定（ADR-0006 §2–§3）：
 * - staleTime 5 分鐘；App 回到前景時重抓已過期的資料（refetchOnWindowFocus，畫面上伺服器算好的招商狀態才不會停在過去）
 * - 重試只針對網路錯誤與 5xx（src/lib/apiError.ts 分類）：最多 3 次、指數退避（1s、2s、4s…上限 30s）。
 *   不重試：取消的請求、PT429／429 限流（顯示「操作太頻繁，請稍後再試」，不自動重送）、
 *   PT404／PT409 與其他 4xx、P0002／55000 等語意上的用戶端錯誤（PostgREST 雖回 500）。
 *   supabase-js 內建的重試已在 client 關閉（src/services/supabase/client.ts），只在這一層重試。
 * - 持久化：只存白名單（queryKey[0] ∈ PERSISTED_QUERY_ROOTS 且 meta.persist === true），保留 7 天，
 *   寫入 SQLite kv（網頁為 localStorage），buster = App 版本＋資料結構版本
 * - 不持久化：搜尋字、使用者位置相關查詢、登入 session、管理員查詢（ADV-08）：
 *   · 有登入 session 的期間（P1 只有管理員會登入）一律不持久化
 *   · 草稿場地（status = 'draft'，只有管理員讀得到）一律不持久化
 *   · 登出或換帳號時清空記憶體快取並刪除持久化快取（bindCacheToAuth，createQueryClient 自動綁定）
 * - 逾時：supabase client 的 db.timeout（15 秒）逾時會被視為網路錯誤並重試（ADV-02，見 repositories/supabase.ts unwrap）
 * - 離線（ADR-0016；連線狀態由 src/services/network 交給 onlineManager）：查詢照樣送、立刻失敗，不暫停、不重試；
 *   連線回來時失敗過的查詢一律重抓。寫入離線時立刻失敗，不排隊。
 */
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import {
  QueryClient,
  defaultShouldDehydrateQuery,
  onlineManager,
  type Query,
  type QueryKey,
} from '@tanstack/react-query';
import Constants from 'expo-constants';

import { MAX_QUERY_RETRIES, MAX_RETRY_DELAY_MS, isRetryableError, retryDelayMs } from '@/lib/apiError';
import { kvStorage } from '@/services/storage/kv';
import { getSupabase } from '@/services/supabase/client';

export const STALE_TIME_MS = 5 * 60 * 1000;
/** 一般查詢在記憶體中保留 24 小時 */
export const GC_TIME_MS = 24 * 60 * 60 * 1000;
/** 持久化快取最多保留 7 天 */
export const PERSIST_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export { MAX_QUERY_RETRIES, MAX_RETRY_DELAY_MS };

/** 可以持久化的 queryKey 第一段（ADR-0006 §2） */
export const PERSISTED_QUERY_ROOTS: ReadonlySet<string> = new Set([
  'venue',
  'district-venues',
  'county-counts',
  'find-venues',
  // 場地頁的攤位營業項目（公開資料，跟著場地頁一起離線可看；「我要賣什麼」的查詢字不持久化）
  'venue-stall-lists',
]);

/**
 * 管理員查詢的 queryKey 第一段（src/features/account/useStaff.ts 的 STAFF_QUERY_KEY 由它組成）。
 * 放在這裡而不是 useStaff：公開的「我的」頁面要用，從 useStaff 匯入會把管理員登入程式打包進網頁版。
 */
export const STAFF_QUERY_ROOT = 'staff';

/** 要持久化的查詢加上這組選項（gcTime ≥ maxAge，否則還沒存就被回收） */
export const persistedQueryOptions = {
  meta: { persist: true },
  gcTime: PERSIST_MAX_AGE_MS,
} as const;

/** 資料結構變動時改這個數字，舊快取會整包丟棄 */
export const CACHE_SCHEMA_VERSION = 2;
const APP_VERSION = Constants.expoConfig?.version ?? '0.0.0';
export const QUERY_CACHE_BUSTER = `${APP_VERSION}+schema${CACHE_SCHEMA_VERSION}`;

/** 第 n 次重試的等待時間（毫秒）：1000 × 2^n，上限 30 秒 */
export function retryDelay(attemptIndex: number): number {
  return retryDelayMs(attemptIndex);
}

/**
 * TanStack Query 的 retry 判斷：failureCount 是已失敗次數（第一次失敗後為 0…）。
 * 只有網路錯誤與 5xx 會重試，最多 3 次。
 */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (!isRetryableError(error)) return false;
  return failureCount < MAX_QUERY_RETRIES;
}

/**
 * 查詢的預設 retry（ADR-0016）：離線時不重試，有網路時照 shouldRetry。
 * 離線還重試只會讓畫面多轉 7 秒才說失敗；連線回來時由 refetchOnReconnect 重抓。
 */
export function retryQuery(failureCount: number, error: unknown): boolean {
  return onlineManager.isOnline() && shouldRetry(failureCount, error);
}

/**
 * 恢復連線時要不要重抓（ADR-0016）：失敗過的查詢一律重抓（即使資料還沒過期），其他照舊（過期才抓）。
 * 不然離線時按過「重試」的頁面，回到有網路後還會掛著「資料暫時無法更新」。
 */
export function refetchOnReconnect(query: Pick<Query, 'state'>): boolean | 'always' {
  return query.state.status === 'error' ? 'always' : true;
}

/** 目前是否有登入 session（由 bindCacheToAuth 維護）；有的話不持久化任何查詢 */
let signedInUserId: string | null = null;

/** 只有管理員讀得到的資料（草稿場地）：不寫進手機 */
function isStaffOnlyData(data: unknown): boolean {
  return typeof data === 'object' && data !== null && (data as { status?: unknown }).status === 'draft';
}

/**
 * 持久化白名單：成功的查詢、queryKey 第一段在白名單內、且明確標記 meta.persist；
 * 而且目前沒有登入 session、資料不是草稿（ADR-0006 §2：不持久化管理員查詢）。
 */
export function shouldPersistQuery(query: Pick<Query, 'queryKey' | 'meta' | 'state'>): boolean {
  if (signedInUserId !== null) return false;
  if (!defaultShouldDehydrateQuery(query as Query)) return false;
  const root = query.queryKey[0];
  if (!(typeof root === 'string' && PERSISTED_QUERY_ROOTS.has(root) && query.meta?.persist === true)) return false;
  return !isStaffOnlyData(query.state.data);
}

/** supabase.auth 需要的最小介面（方法寫法：與 supabase-js 的 AuthChangeEvent／Session 型別相容） */
export interface AuthLike {
  onAuthStateChange(callback: (event: string, session: { user?: { id?: string } } | null) => void): {
    data: { subscription: { unsubscribe(): void } };
  };
}

/**
 * 登入狀態 → 快取（ADV-08）：
 * - 有 session 的期間不持久化任何查詢（P1 會登入的只有管理員／審核員，他們看得到草稿）
 * - 使用者從「某個帳號」變成「沒有」或「另一個帳號」（登出、換人）→ 清空記憶體快取並刪除持久化快取，
 *   管理員看過的資料不會留給下一個用這支手機的人（創辦人會把手機借給攤販試用）
 * - 匿名 → 登入不必清（匿名資料是公開資料的子集）
 * 回呼裡不呼叫任何 supabase 方法也不 await（supabase-js 的建議，避免死結）。回傳解除綁定的函式。
 */
export function bindCacheToAuth(
  auth: AuthLike,
  client: Pick<QueryClient, 'clear'>,
  persister: { removeClient: () => unknown },
): () => void {
  let current: string | null = null;
  const { data } = auth.onAuthStateChange((_event, session) => {
    const next = session?.user?.id ?? null;
    if (current !== null && next !== current) {
      client.clear();
      const warn = (e: unknown) =>
        console.warn('[query] 刪除持久化快取失敗：', e instanceof Error ? e.message : e);
      try {
        Promise.resolve(persister.removeClient()).catch(warn);
      } catch (e) {
        warn(e);
      }
    }
    current = next;
    signedInUserId = next;
  });
  return () => {
    data.subscription.unsubscribe();
    current = null;
    signedInUserId = null;
  };
}

/** 「清除快取」不動的查詢：管理員查詢（本來就不存進手機；重設會打斷正在進行的管理流程，例如匯入進度） */
export function isKeptOnClearCache(queryKey: QueryKey): boolean {
  return queryKey[0] === STAFF_QUERY_ROOT;
}

/**
 * 「我的 → 清除快取」（APP_SPEC §4.9）：清掉這支手機上的場地資料副本，正在顯示的畫面重新從網路讀。
 * - 一定要連記憶體一起清：persister 在每次快取變動時把「整個記憶體快取」寫回手機（節流 1 秒，寫的是最後一份快照），
 *   只刪手機上的那份，下一次變動就把舊資料原樣寫回去（測試的對照組）。
 * - 先重設記憶體、再刪手機上的那份：重設是同步的，從這一刻起產生的快照（包括已經在排隊的那一份）都不含舊資料；
 *   重設也會取消還在讀的舊請求，舊結果不會晚一步放回來。
 * - 不等重新讀取完成：沒有網路時會一直等（網頁版會暫停到連上網路），讀不到不算清除失敗，由各畫面顯示讀取失敗。
 * - 收藏存在另一張表（favoritesStorage），不受影響（APP_SPEC §4.9 驗收：清除快取不會清掉收藏）。
 * - 呼叫前要確定已經從手機讀出持久化快取（useIsRestoring() 為 false）：還在讀的時候清，讀完會把舊資料放回記憶體。
 */
export async function clearQueryCache(
  client: Pick<QueryClient, 'resetQueries'>,
  persister: { removeClient: () => unknown },
  keep: (queryKey: QueryKey) => boolean = isKeptOnClearCache,
): Promise<void> {
  void client.resetQueries({ predicate: (q) => !keep(q.queryKey) }).catch(() => undefined);
  await persister.removeClient();
}

export interface CreateQueryClientOptions {
  /** 要綁定的登入狀態來源；預設為 supabase client 的 auth（未設定 Supabase 時不綁定）；null 表示不綁定 */
  auth?: AuthLike | null;
}

export function createQueryClient(opts: CreateQueryClientOptions = {}): QueryClient {
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: STALE_TIME_MS,
        gcTime: GC_TIME_MS,
        retry: retryQuery,
        retryDelay,
        // App 回到前景（手機是 AppState，_layout.tsx 交給 focusManager；網頁是分頁切回來）時重抓「已過期」的資料。
        // 清單卡片的招商狀態是伺服器讀取當下算的：以前這裡是 false，App 放在背景跨過截止時刻，回來後卡片一直是
        // 「招商中」，點進去場地頁（用共用時鐘當場算）卻是「已截止」。只重抓超過 staleTime（5 分鐘）的，不會每次切回來都送請求。
        refetchOnWindowFocus: true,
        refetchOnReconnect,
        // 離線時照樣送出第一次請求、立刻失敗，不停在「暫停」（畫面會一直轉圈）；偵測錯了請求照樣成功（ADR-0016）
        networkMode: 'always',
      },
      // 寫入（P1b 投稿等）不自動重送：PT429／PT409 必須交給使用者決定。
      // 離線時立刻失敗，不排隊等連線後自動送出（管理員以為沒送出、之後卻被送出，ADR-0016）
      mutations: { retry: false, networkMode: 'always' },
    },
  });
  const auth = opts.auth === undefined ? (getSupabase()?.auth ?? null) : opts.auth;
  if (auth) bindCacheToAuth(auth, client, queryPersister);
  return client;
}

export const queryPersister = createAsyncStoragePersister({
  storage: kvStorage,
  key: 'vendorlife.query-cache.v2',
  throttleTime: 1000,
});

/** PersistQueryClientProvider 的 persistOptions */
export const persistOptions = {
  persister: queryPersister,
  maxAge: PERSIST_MAX_AGE_MS,
  buster: QUERY_CACHE_BUSTER,
  dehydrateOptions: { shouldDehydrateQuery: shouldPersistQuery },
};
