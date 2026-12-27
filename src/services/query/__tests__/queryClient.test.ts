import { afterEach, describe, expect, it } from '@jest/globals';
import { QueryObserver, focusManager, onlineManager, type Query } from '@tanstack/react-query';

import { RATE_LIMIT_MESSAGE, userErrorMessage } from '@/lib/apiError';
import {
  MAX_QUERY_RETRIES,
  PERSIST_MAX_AGE_MS,
  QUERY_CACHE_BUSTER,
  STALE_TIME_MS,
  createQueryClient,
  persistOptions,
  persistedQueryOptions,
  refetchOnReconnect,
  retryDelay,
  retryQuery,
  shouldPersistQuery,
  shouldRetry,
} from '@/services/query/queryClient';
import { unwrap } from '@/services/repositories/supabase';
import { RepositoryError } from '@/services/repositories/types';

function q(queryKey: unknown[], meta?: Record<string, unknown>, status: 'success' | 'error' | 'pending' = 'success') {
  return { queryKey, meta, state: { status } } as unknown as Pick<Query, 'queryKey' | 'meta' | 'state'>;
}

describe('持久化白名單', () => {
  it('queryKey[0] 在白名單且 meta.persist === true 才持久化', () => {
    for (const root of ['venue', 'district-venues', 'county-counts', 'find-venues', 'venue-stall-lists']) {
      expect(shouldPersistQuery(q([root, 'x'], { persist: true }))).toBe(true);
    }
  });

  it('沒有 meta.persist 不持久化', () => {
    expect(shouldPersistQuery(q(['venue', 'x']))).toBe(false);
    expect(shouldPersistQuery(q(['venue', 'x'], { persist: 'yes' }))).toBe(false);
  });

  it('不在白名單的 key（搜尋、附近、bbox、我要賣什麼）即使標記也不持久化', () => {
    for (const root of ['venue-search', 'nearby', 'bbox', 'district-counts', 'recent-fees', 'stall-search', 'nearest-venues']) {
      expect(shouldPersistQuery(q([root, 'x'], { persist: true }))).toBe(false);
    }
  });

  it('草稿場地（只有管理員讀得到）不持久化；公開場地與「找不到」照常（ADV-08）', () => {
    const withData = (data: unknown) =>
      ({ queryKey: ['venue', 'x'], meta: { persist: true }, state: { status: 'success', data } }) as unknown as Pick<
        Query,
        'queryKey' | 'meta' | 'state'
      >;
    expect(shouldPersistQuery(withData({ id: 'x', status: 'draft' }))).toBe(false);
    expect(shouldPersistQuery(withData({ id: 'x', status: 'published' }))).toBe(true);
    expect(shouldPersistQuery(withData({ id: 'x', status: 'temporarily_closed' }))).toBe(true);
    expect(shouldPersistQuery(withData(null))).toBe(true);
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

describe('重試規則（只重試網路錯誤與 5xx，最多 3 次）', () => {
  it('最多 3 次；取消不重試', () => {
    expect(MAX_QUERY_RETRIES).toBe(3);
    expect(shouldRetry(0, new Error('network'))).toBe(true);
    expect(shouldRetry(2, new Error('network'))).toBe(true);
    expect(shouldRetry(3, new Error('network'))).toBe(false);
    const abort = new Error('x');
    abort.name = 'AbortError';
    expect(shouldRetry(0, abort)).toBe(false);
  });

  it('網路錯誤（status 0）與 5xx 重試', () => {
    expect(shouldRetry(0, new RepositoryError('offline', 0, null))).toBe(true);
    expect(shouldRetry(0, new RepositoryError('down', 500, null))).toBe(true);
    expect(shouldRetry(0, new RepositoryError('down', 503, null))).toBe(true);
    expect(shouldRetry(0, new RepositoryError('schema cache', 503, 'PGRST002'))).toBe(true);
  });

  it('PT429／429 限流不重試（不自動重送）', () => {
    expect(shouldRetry(0, new RepositoryError('busy', 429, 'PT429'))).toBe(false);
    expect(shouldRetry(0, new RepositoryError('busy', 429, null))).toBe(false);
  });

  it('PT404／PT409 與其他 4xx 不重試', () => {
    expect(shouldRetry(0, new RepositoryError('gone', 404, 'PT404'))).toBe(false);
    expect(shouldRetry(0, new RepositoryError('stale', 409, 'PT409'))).toBe(false);
    expect(shouldRetry(0, new RepositoryError('bad', 400, '22023'))).toBe(false);
    expect(shouldRetry(0, new RepositoryError('denied', 401, '42501'))).toBe(false);
    expect(shouldRetry(0, new RepositoryError('bad', 400, null))).toBe(false);
  });

  it('PostgREST 回 500 但語意是用戶端錯誤（P0002、55000）不重試', () => {
    expect(shouldRetry(0, new RepositoryError('not found', 500, 'P0002'))).toBe(false);
    expect(shouldRetry(0, new RepositoryError('state', 500, '55000'))).toBe(false);
  });

  it('程式錯誤（非網路、無狀態）不重試', () => {
    expect(shouldRetry(0, new TypeError("Cannot read properties of undefined (reading 'id')"))).toBe(false);
  });

  it('退避 1s、2s、4s…上限 30 秒', () => {
    expect([0, 1, 2].map(retryDelay)).toEqual([1000, 2000, 4000]);
    expect(retryDelay(10)).toBe(30000);
  });

  it('unwrap 產生的錯誤：supabase-js 網路錯誤（status 0、code 空字串）會重試；PT429 不會', () => {
    let network: unknown;
    try {
      unwrap({ data: null, error: { message: 'TypeError: Network request failed', code: '' }, status: 0 }, '讀取');
    } catch (e) {
      network = e;
    }
    expect(network).toBeInstanceOf(RepositoryError);
    expect((network as RepositoryError).code).toBeNull();
    expect(shouldRetry(0, network)).toBe(true);

    let limited: unknown;
    try {
      unwrap({ data: null, error: { message: 'too many', code: 'PT429' }, status: 429 }, '送出');
    } catch (e) {
      limited = e;
    }
    expect(shouldRetry(0, limited)).toBe(false);
    expect(userErrorMessage(limited)).toBe(RATE_LIMIT_MESSAGE);
  });
});

describe('QueryClient 預設值實際套用重試規則', () => {
  /**
   * 用真正的 QueryClient 跑 query()，計算 queryFn 被呼叫幾次（retryDelay 設 0 免等待）。
   * 不用已棄用的 fetchQuery（STRICT_API 問題 1）。query() 只在「選項與 client 預設都沒設定 retry」時才改成不重試
   * （query-core queryClient.js：先 defaultQueryOptions 再補 retry: false），所以這裡驗的正是 client 預設的 shouldRetry。
   */
  async function attemptsFor(error: unknown): Promise<number> {
    const client = createQueryClient();
    let calls = 0;
    await client
      .query({
        queryKey: ['retry-test', String(Math.random())],
        queryFn: async () => {
          calls += 1;
          throw error;
        },
        retryDelay: 0,
      })
      .catch(() => undefined);
    client.clear();
    return calls;
  }

  it('預設選項就是 retryQuery（有網路時＝shouldRetry）／retryDelay；寫入不自動重送', () => {
    const d = createQueryClient().getDefaultOptions();
    expect(d.queries?.retry).toBe(retryQuery);
    expect(d.queries?.retryDelay).toBe(retryDelay);
    expect(d.mutations?.retry).toBe(false);
  });

  it('5xx／網路錯誤：1 次＋重試 3 次 = 4 次', async () => {
    expect(await attemptsFor(new RepositoryError('down', 503, null))).toBe(4);
    expect(await attemptsFor(new RepositoryError('offline', 0, null))).toBe(4);
  });

  it('PT429、PT404、PT409、22023：只呼叫 1 次', async () => {
    expect(await attemptsFor(new RepositoryError('busy', 429, 'PT429'))).toBe(1);
    expect(await attemptsFor(new RepositoryError('gone', 404, 'PT404'))).toBe(1);
    expect(await attemptsFor(new RepositoryError('stale', 409, 'PT409'))).toBe(1);
    expect(await attemptsFor(new RepositoryError('bad', 400, '22023'))).toBe(1);
  });
});

describe('App 回到前景：重抓已過期的資料', () => {
  // focusManager 是全 App 共用的：每個測試結束都交還給預設（看畫面是否可見）
  afterEach(() => focusManager.setFocused(undefined));

  /**
   * 畫面上有一份放了 ageMs 的資料，App 從背景回到前景，查詢被重抓幾次。
   * refetchOnMount 關掉：只看「回到前景」這件事，不讓掛上畫面時的重抓混進來。
   */
  async function refetchesOnForeground(ageMs: number): Promise<number> {
    const client = createQueryClient();
    client.mount();
    const queryKey = ['foreground-test', String(Math.random())];
    client.setQueryData(queryKey, 'old', { updatedAt: Date.now() - ageMs });
    let calls = 0;
    const observer = new QueryObserver(client, {
      queryKey,
      queryFn: async () => {
        calls += 1;
        return 'new';
      },
      refetchOnMount: false,
    });
    const unsubscribe = observer.subscribe(() => undefined);
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    unsubscribe();
    client.unmount();
    client.clear();
    return calls;
  }

  it('超過 5 分鐘的資料：回到前景重抓一次（清單的招商狀態才不會停在截止前）', async () => {
    expect(createQueryClient().getDefaultOptions().queries?.refetchOnWindowFocus).toBe(true);
    expect(await refetchesOnForeground(STALE_TIME_MS + 60_000)).toBe(1);
  });

  it('5 分鐘內的資料：回到前景不重抓（不會每次切回來都送請求）', async () => {
    expect(await refetchesOnForeground(60_000)).toBe(0);
  });
});

describe('離線（ADR-0016）', () => {
  // onlineManager 是全 App 共用的：每個測試結束都改回有網路，不影響其他測試
  afterEach(() => onlineManager.setOnline(true));

  it('retryQuery：有網路時與 shouldRetry 完全相同', () => {
    onlineManager.setOnline(true);
    const errors = [
      new RepositoryError('offline', 0, null),
      new RepositoryError('down', 503, null),
      new RepositoryError('busy', 429, 'PT429'),
      new RepositoryError('gone', 404, 'PT404'),
      new Error('bug'),
    ];
    for (const e of errors) {
      for (const n of [0, 1, 2, 3]) expect(retryQuery(n, e)).toBe(shouldRetry(n, e));
    }
  });

  it('retryQuery：離線時一律不重試（連網路錯誤、5xx 也不重試）', () => {
    onlineManager.setOnline(false);
    expect(retryQuery(0, new RepositoryError('offline', 0, null))).toBe(false);
    expect(retryQuery(0, new RepositoryError('down', 503, null))).toBe(false);
  });

  it('離線時查詢照樣送出一次、立刻失敗，不停在「暫停」（畫面不會一直轉圈）', async () => {
    onlineManager.setOnline(false);
    const client = createQueryClient();
    let calls = 0;
    const result = await client
      .query({
        queryKey: ['offline-test', String(Math.random())],
        queryFn: async () => {
          calls += 1;
          throw new RepositoryError('Network request failed', 0, null);
        },
      })
      .then(
        () => 'resolved',
        () => 'rejected',
      );
    expect(result).toBe('rejected');
    expect(calls).toBe(1);
    client.clear();
  });

  it('恢復連線：失敗過的查詢一律重抓，其他照舊（過期才抓）', () => {
    const state = (status: 'pending' | 'error' | 'success') => ({ state: { status } }) as unknown as Pick<Query, 'state'>;
    expect(refetchOnReconnect(state('error'))).toBe('always');
    expect(refetchOnReconnect(state('success'))).toBe(true);
    expect(refetchOnReconnect(state('pending'))).toBe(true);
    expect(createQueryClient().getDefaultOptions().queries?.refetchOnReconnect).toBe(refetchOnReconnect);
  });

  it('查詢與寫入都是 networkMode always：寫入離線時立刻失敗，不排隊等連線後自動送出', async () => {
    const client = createQueryClient();
    const d = client.getDefaultOptions();
    expect(d.queries?.networkMode).toBe('always');
    expect(d.mutations?.networkMode).toBe('always');

    onlineManager.setOnline(false);
    let calls = 0;
    const mutation = client.getMutationCache().build(client, {
      mutationFn: async () => {
        calls += 1;
        throw new RepositoryError('Network request failed', 0, null);
      },
    });
    await expect(mutation.execute(undefined)).rejects.toBeInstanceOf(RepositoryError);
    expect(calls).toBe(1);
    expect(mutation.state.isPaused).toBe(false);
    client.clear();
  });
});
