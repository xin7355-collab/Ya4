/**
 * TanStack Query 設定（ADR-0006 §2–§3）：
 * - staleTime 5 分鐘
 * - retry 3 次、指數退避（1s、2s、4s…上限 30s）；取消的請求不重試；4xx 不重試（429 例外）
 * - 持久化：只存白名單（queryKey[0] ∈ PERSISTED_QUERY_ROOTS 且 meta.persist === true），保留 7 天，
 *   寫入 SQLite kv（網頁為 localStorage），buster = App 版本＋資料結構版本
 * - 不持久化：搜尋字、使用者位置相關查詢、登入 session、管理員查詢
 */
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import { QueryClient, defaultShouldDehydrateQuery, type Query } from '@tanstack/react-query';
import Constants from 'expo-constants';

import { kvStorage } from '@/services/storage/kv';

export const STALE_TIME_MS = 5 * 60 * 1000;
/** 一般查詢在記憶體中保留 24 小時 */
export const GC_TIME_MS = 24 * 60 * 60 * 1000;
/** 持久化快取最多保留 7 天 */
export const PERSIST_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_RETRY_DELAY_MS = 30 * 1000;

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
  return Math.min(1000 * 2 ** attemptIndex, MAX_RETRY_DELAY_MS);
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

function httpStatusOf(error: unknown): number | null {
  if (error && typeof error === 'object' && 'status' in error) {
    const s = (error as { status: unknown }).status;
    return typeof s === 'number' ? s : null;
  }
  return null;
}

export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (isAbortError(error)) return false;
  const status = httpStatusOf(error);
  // 4xx 是請求本身的問題，重試也一樣；429（太頻繁）例外，照退避再試
  if (status != null && status >= 400 && status < 500 && status !== 429) return false;
  return failureCount < 3;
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
