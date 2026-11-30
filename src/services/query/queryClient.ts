/**
 * TanStack Query 設定（ADR-0006 §2–§3）：
 * - staleTime 5 分鐘
 * - 重試只針對網路錯誤與 5xx（src/lib/apiError.ts 分類）：最多 3 次、指數退避（1s、2s、4s…上限 30s）。
 *   不重試：取消的請求、PT429／429 限流（顯示「操作太頻繁，請稍後再試」，不自動重送）、
 *   PT404／PT409 與其他 4xx、P0002／55000 等語意上的用戶端錯誤（PostgREST 雖回 500）。
 *   supabase-js 內建的重試已在 client 關閉（src/services/supabase/client.ts），只在這一層重試。
 * - 持久化：只存白名單（queryKey[0] ∈ PERSISTED_QUERY_ROOTS 且 meta.persist === true），保留 7 天，
 *   寫入 SQLite kv（網頁為 localStorage），buster = App 版本＋資料結構版本
 * - 不持久化：搜尋字、使用者位置相關查詢、登入 session、管理員查詢
 */
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import { QueryClient, defaultShouldDehydrateQuery, type Query } from '@tanstack/react-query';
import Constants from 'expo-constants';

import { MAX_QUERY_RETRIES, MAX_RETRY_DELAY_MS, isRetryableError, retryDelayMs } from '@/lib/apiError';
import { kvStorage } from '@/services/storage/kv';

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
]);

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

/** 持久化白名單：成功的查詢、queryKey 第一段在白名單內、且明確標記 meta.persist */
export function shouldPersistQuery(query: Pick<Query, 'queryKey' | 'meta' | 'state'>): boolean {
  if (!defaultShouldDehydrateQuery(query as Query)) return false;
  const root = query.queryKey[0];
  return typeof root === 'string' && PERSISTED_QUERY_ROOTS.has(root) && query.meta?.persist === true;
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: STALE_TIME_MS,
        gcTime: GC_TIME_MS,
        retry: shouldRetry,
        retryDelay,
        refetchOnWindowFocus: false,
      },
      // 寫入（P1b 投稿等）不自動重送：PT429／PT409 必須交給使用者決定
      mutations: { retry: false },
    },
  });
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
