import { describe, expect, it } from '@jest/globals';
import type { Query } from '@tanstack/react-query';

import {
  PERSIST_MAX_AGE_MS,
  QUERY_CACHE_BUSTER,
  persistOptions,
  persistedQueryOptions,
  retryDelay,
  shouldPersistQuery,
  shouldRetry,
} from '@/services/query/queryClient';
import { RepositoryError } from '@/services/repositories/types';

function q(queryKey: unknown[], meta?: Record<string, unknown>, status: 'success' | 'error' | 'pending' = 'success') {
  return { queryKey, meta, state: { status } } as unknown as Pick<Query, 'queryKey' | 'meta' | 'state'>;
}

describe('持久化白名單', () => {
  it('queryKey[0] 在白名單且 meta.persist === true 才持久化', () => {
    for (const root of ['venue', 'district-venues', 'county-counts', 'find-venues']) {
      expect(shouldPersistQuery(q([root, 'x'], { persist: true }))).toBe(true);
    }
  });

  it('沒有 meta.persist 不持久化', () => {
    expect(shouldPersistQuery(q(['venue', 'x']))).toBe(false);
    expect(shouldPersistQuery(q(['venue', 'x'], { persist: 'yes' }))).toBe(false);
  });

  it('不在白名單的 key（搜尋、附近、bbox）即使標記也不持久化', () => {
    for (const root of ['venue-search', 'nearby', 'bbox', 'district-counts', 'recent-fees']) {
      expect(shouldPersistQuery(q([root, 'x'], { persist: true }))).toBe(false);
    }
  });

  it('失敗或載入中的查詢不持久化', () => {
    expect(shouldPersistQuery(q(['venue', 'x'], { persist: true }, 'error'))).toBe(false);
    expect(shouldPersistQuery(q(['venue', 'x'], { persist: true }, 'pending'))).toBe(false);
  });

  it('maxAge 7 天；持久化查詢 gcTime ≥ maxAge；buster 含 App 版本與結構版本', () => {
    expect(PERSIST_MAX_AGE_MS).toBe(7 * 24 * 60 * 60 * 1000);
    expect(persistOptions.maxAge).toBe(PERSIST_MAX_AGE_MS);
    expect(persistedQueryOptions.gcTime).toBeGreaterThanOrEqual(PERSIST_MAX_AGE_MS);
    expect(QUERY_CACHE_BUSTER).toMatch(/\+schema\d+$/);
    expect(persistOptions.dehydrateOptions.shouldDehydrateQuery).toBe(shouldPersistQuery);
  });
});

describe('重試規則', () => {
  it('最多 3 次；取消不重試', () => {
    expect(shouldRetry(0, new Error('network'))).toBe(true);
    expect(shouldRetry(3, new Error('network'))).toBe(false);
    const abort = new Error('x');
    abort.name = 'AbortError';
    expect(shouldRetry(0, abort)).toBe(false);
  });

  it('4xx 不重試，429 例外；5xx 重試', () => {
    expect(shouldRetry(0, new RepositoryError('bad', 400, null))).toBe(false);
    expect(shouldRetry(0, new RepositoryError('denied', 401, null))).toBe(false);
    expect(shouldRetry(0, new RepositoryError('busy', 429, null))).toBe(true);
    expect(shouldRetry(0, new RepositoryError('down', 503, null))).toBe(true);
  });

  it('退避上限 30 秒', () => {
    expect([0, 1, 2].map(retryDelay)).toEqual([1000, 2000, 4000]);
    expect(retryDelay(10)).toBe(30000);
  });
});
