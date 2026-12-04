/**
 * 「我的 → 清除快取」（APP_SPEC §4.9）：clearQueryCache 用真的 QueryClient 與真的 persister（記憶體版儲存）驗證。
 *
 * 重點是順序：persister 每次快取變動都把「整個記憶體快取」寫回手機（節流，寫最後一份快照）。
 * 只刪手機上的那份會被下一次變動寫回去（對照組那一題）；先重設記憶體再刪，之後寫入的快照就只剩重新讀到的資料。
 */
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { persistQueryClientSubscribe } from '@tanstack/react-query-persist-client';

import {
  clearQueryCache,
  isKeptOnClearCache,
  persistedQueryOptions,
  shouldPersistQuery,
  STAFF_QUERY_ROOT,
} from '@/services/query/queryClient';

const KEY = 'test.query-cache';
/** 節流間隔（正式是 1 秒；測試用短一點，但要比一次 fetchQuery 長，才排得出「排隊中的舊快照」） */
const THROTTLE_MS = 60;

const OLD_A = { id: 'a', name: '舊資料東區市場', status: 'published' };
const OLD_B = { id: 'b', name: '舊資料西區夜市', status: 'published' };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 等到條件成立（最多約 2 秒）；不成立就讓測試失敗並說明在等什麼 */
async function waitFor(what: string, cond: () => boolean) {
  for (let i = 0; i < 200; i += 1) {
    if (cond()) return;
    await sleep(10);
  }
  throw new Error(`等不到：${what}`);
}

/** 記憶體版儲存：記下每一次寫入、刪除 */
function memoryStorage() {
  const map = new Map<string, string>();
  const log: string[] = [];
  return {
    map,
    log,
    storage: {
      getItem: async (k: string) => map.get(k) ?? null,
      setItem: async (k: string, v: string) => {
        log.push('set');
        map.set(k, v);
      },
      removeItem: async (k: string) => {
        log.push('remove');
        map.delete(k);
      },
    },
  };
}

const clients: QueryClient[] = [];
const cleanups: (() => void)[] = [];
function newClient() {
  const c = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(c);
  return c;
}
afterEach(() => {
  cleanups.splice(0).forEach((f) => f());
  // 清掉查詢與回收計時器（persistedQueryOptions 的 gcTime 是 7 天），jest 才不會卡著不結束
  clients.splice(0).forEach((c) => c.clear());
});

/** 跟 App 一樣接上持久化（白名單 shouldPersistQuery） */
function persistedSetup() {
  const mem = memoryStorage();
  const persister = createAsyncStoragePersister({ storage: mem.storage, key: KEY, throttleTime: THROTTLE_MS });
  const client = newClient();
  cleanups.push(
    persistQueryClientSubscribe({
      queryClient: client,
      persister,
      buster: 'test',
      dehydrateOptions: { shouldDehydrateQuery: shouldPersistQuery },
    }),
  );
  const fetchVenue = (v: typeof OLD_A) =>
    client.fetchQuery({ queryKey: ['venue', v.id], queryFn: async () => v, ...persistedQueryOptions });
  return { mem, persister, client, fetchVenue };
}

describe('clearQueryCache：記憶體與順序', () => {
  it('先重設記憶體、再刪手機上的快取；搜尋等公開查詢也清掉，管理員查詢不動', async () => {
    const client = newClient();
    client.setQueryData(['venue', 'a'], OLD_A);
    client.setQueryData(['venue-search', '東區'], [OLD_A]);
    client.setQueryData([STAFF_QUERY_ROOT, 'admin', 'venues'], ['草稿場地']);
    const seenWhenRemoving: unknown[] = [];
    const persister = {
      removeClient: jest.fn(async () => {
        seenWhenRemoving.push(client.getQueryData(['venue', 'a']));
      }),
    };

    await clearQueryCache(client, persister);

    expect(persister.removeClient).toHaveBeenCalledTimes(1);
    expect(seenWhenRemoving).toEqual([undefined]);
    expect(client.getQueryData(['venue', 'a'])).toBeUndefined();
    expect(client.getQueryData(['venue-search', '東區'])).toBeUndefined();
    expect(client.getQueryData([STAFF_QUERY_ROOT, 'admin', 'venues'])).toEqual(['草稿場地']);
  });

  it('管理員查詢的判斷只看第一段是不是 staff', () => {
    expect(isKeptOnClearCache([STAFF_QUERY_ROOT])).toBe(true);
    expect(isKeptOnClearCache([STAFF_QUERY_ROOT, 'admin', 'import'])).toBe(true);
    expect(isKeptOnClearCache(['venue', STAFF_QUERY_ROOT])).toBe(false);
    expect(isKeptOnClearCache(['staffing'])).toBe(false);
    expect(isKeptOnClearCache([])).toBe(false);
    expect(STAFF_QUERY_ROOT).toBe('staff');
  });

  it('正在畫面上的查詢在背景重新讀到最新資料；不在畫面上的只清掉，下次打開再讀', async () => {
    const client = newClient();
    client.setQueryData(['venue', 'shown'], { v: 'old' });
    client.setQueryData(['venue', 'hidden'], { v: 'old' });
    let version = 'old';
    const fetchShown = jest.fn(async () => ({ v: version }));
    const observer = new QueryObserver(client, { queryKey: ['venue', 'shown'], queryFn: fetchShown, staleTime: Infinity });
    cleanups.push(observer.subscribe(() => undefined));
    expect(fetchShown).not.toHaveBeenCalled();

    version = 'new';
    await clearQueryCache(client, { removeClient: async () => undefined });

    await waitFor('畫面上的查詢讀到新資料', () => (client.getQueryData(['venue', 'shown']) as { v: string } | undefined)?.v === 'new');
    expect(fetchShown).toHaveBeenCalledTimes(1);
    expect(client.getQueryData(['venue', 'hidden'])).toBeUndefined();
  });

  it('不等重新讀取完成（沒有網路時會一直等）：清除本身馬上完成', async () => {
    const client = newClient();
    client.setQueryData(['venue', 'shown'], { v: 'old' });
    const never = jest.fn(() => new Promise<{ v: string }>(() => undefined));
    const observer = new QueryObserver(client, { queryKey: ['venue', 'shown'], queryFn: never, staleTime: Infinity });
    cleanups.push(observer.subscribe(() => undefined));

    await expect(clearQueryCache(client, { removeClient: () => undefined })).resolves.toBeUndefined();

    expect(never).toHaveBeenCalledTimes(1);
    expect(client.getQueryData(['venue', 'shown'])).toBeUndefined();
  });

  it('重設會取消還在讀的舊請求：舊結果晚一步回來也不會放回快取', async () => {
    const client = newClient();
    let release: (v: typeof OLD_A) => void = () => undefined;
    const slow = new Promise<typeof OLD_A>((r) => {
      release = r;
    });
    const pending = client.prefetchQuery({ queryKey: ['venue', 'slow'], queryFn: () => slow });

    await clearQueryCache(client, { removeClient: async () => undefined });
    release(OLD_A);
    await pending;
    await sleep(0);

    expect(client.getQueryData(['venue', 'slow'])).toBeUndefined();
  });

  it('刪手機上的快取失敗會往外丟（畫面顯示「沒有清除成功」），記憶體仍已重設', async () => {
    const client = newClient();
    client.setQueryData(['venue', 'a'], OLD_A);
    await expect(
      clearQueryCache(client, {
        removeClient: async () => {
          throw new Error('SQLITE_BUSY');
        },
      }),
    ).rejects.toThrow('SQLITE_BUSY');
    expect(client.getQueryData(['venue', 'a'])).toBeUndefined();
  });
});

describe('clearQueryCache：接上真的持久化', () => {
  it('對照組：只刪手機上的快取、不重設記憶體 → 下一次快取變動就把舊資料寫回去（所以要先重設）', async () => {
    const { mem, persister, fetchVenue } = persistedSetup();
    await fetchVenue(OLD_A);
    await waitFor('舊資料寫進手機', () => mem.map.get(KEY)?.includes(OLD_A.name) === true);

    await persister.removeClient();
    expect(mem.map.has(KEY)).toBe(false);

    await fetchVenue(OLD_B); // 任何一次快取變動，例如打開另一個場地
    await waitFor('下一份快照寫進手機', () => mem.map.has(KEY));
    expect(mem.map.get(KEY)).toContain(OLD_A.name);
  });

  it('清除後，手機上的快取不再有舊資料；清除當下還有一份排隊中的舊快照也一樣', async () => {
    const { mem, persister, client, fetchVenue } = persistedSetup();
    await fetchVenue(OLD_A);
    await waitFor('舊資料寫進手機', () => mem.map.get(KEY)?.includes(OLD_A.name) === true);
    // 剛寫完一次，節流還在等：這一筆的快照（含兩個舊場地）排在佇列裡
    await fetchVenue(OLD_B);
    expect(mem.map.get(KEY)).not.toContain(OLD_B.name);

    await clearQueryCache(client, persister);
    expect(mem.log.at(-1)).toBe('remove');

    await sleep(THROTTLE_MS * 4);
    const stored = mem.map.get(KEY) ?? '';
    expect(stored).not.toContain(OLD_A.name);
    expect(stored).not.toContain(OLD_B.name);
  });

  it('清除後重新讀到的資料照常存進手機（不是把持久化關掉）', async () => {
    const { mem, persister, client, fetchVenue } = persistedSetup();
    await fetchVenue(OLD_A);
    await waitFor('舊資料寫進手機', () => mem.map.get(KEY)?.includes(OLD_A.name) === true);

    await clearQueryCache(client, persister);
    const fresh = { ...OLD_A, name: '新資料東區市場' };
    await fetchVenue(fresh);

    await waitFor('新資料寫進手機', () => mem.map.get(KEY)?.includes(fresh.name) === true);
    expect(mem.map.get(KEY)).not.toContain(OLD_A.name);
  });
});
