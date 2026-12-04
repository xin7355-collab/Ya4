/**
 * 找攤位的查詢（APP_SPEC §4.5 驗收：「同一時間只有 1 個請求；換條件會取消舊請求」）。
 *
 * 專案沒有元件測試工具，直接用 TanStack 的 InfiniteQueryObserver 跑 useFindVenues 用的同一組選項
 * （findVenuesQueryOptions）＋App 的 QueryClient 設定：observer.setOptions＝畫面換了篩選條件，
 * unsubscribe＝離開畫面。假的 repository 照正式版的行為：收到的 signal 被取消時以 AbortError 結束
 * （Supabase 版把 signal 交給 PostgREST 的 abortSignal，請求真的中斷）。
 *
 * 防的是：queryFn 沒把 signal 交給 repository（或改寫時漏掉）時，換條件後舊請求照樣跑完，
 * 快速點三個篩選就有三個找攤位請求同時在排隊（全域併發只有 2，連帶卡住其他畫面的請求）。
 */
import { afterEach, describe, expect, it } from '@jest/globals';
import { InfiniteQueryObserver, type QueryClient } from '@tanstack/react-query';

import { findVenuesQueryOptions } from '@/features/venues/hooks';
import { FIND_PAGE_SIZE, normalizeFindFilters } from '@/lib/findVenues';
import { createQueryClient } from '@/services/query/queryClient';
import { setVenueRepositoryForTesting, type VenueRepository } from '@/services/repositories';
import type { FindVenuesFilters, FindVenuesPage, FoundVenue } from '@/types/domain';

interface Call {
  filters: FindVenuesFilters;
  page: FindVenuesPage | undefined;
  signal: AbortSignal;
  /** 伺服器回應了（測試呼叫 respond） */
  answered: boolean;
  respond: (rows: FoundVenue[]) => void;
}

/** 假的 repository：每次 findVenues 記一筆、等測試回應；signal 被取消就以 AbortError 結束 */
function fakeRepository() {
  const calls: Call[] = [];
  const repo = {
    findVenues(filters: FindVenuesFilters, page?: FindVenuesPage, opts?: { signal?: AbortSignal }) {
      const signal = opts?.signal;
      // 沒拿到 signal＝換條件時取消不了：直接讓測試失敗，訊息說清楚為什麼
      if (!signal) return Promise.reject(new Error('findVenues 沒有收到 signal：換條件時舊請求無法取消'));
      return new Promise<FoundVenue[]>((resolve, reject) => {
        const call: Call = {
          filters,
          page,
          signal,
          answered: false,
          respond: (rows) => {
            call.answered = true;
            resolve(rows);
          },
        };
        calls.push(call);
        signal.addEventListener('abort', () => {
          const e = new Error('請求已取消');
          e.name = 'AbortError';
          reject(e);
        });
      });
    },
  };
  /** 還在跑的請求：沒被取消、伺服器也還沒回應 */
  const inFlight = () => calls.filter((c) => !c.signal.aborted && !c.answered);
  return { repo: repo as unknown as VenueRepository, calls, inFlight };
}

/** 一頁假資料（只有 id，查詢層不看其他欄位） */
function rows(n: number, prefix: string): FoundVenue[] {
  return Array.from({ length: n }, (_, i) => ({ id: `${prefix}-${i}` }) as FoundVenue);
}

/** 等 TanStack 把排好的工作做完（通知與 fetch 都排在下一輪） */
async function settle() {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}

const options = (f: FindVenuesFilters) => findVenuesQueryOptions(normalizeFindFilters(f));

let client: QueryClient | null = null;
let stopObserving: (() => void) | null = null;

function start(f: FindVenuesFilters) {
  client = createQueryClient({ auth: null });
  const observer = new InfiniteQueryObserver(client, options(f));
  const unsubscribe = observer.subscribe(() => undefined);
  stopObserving = unsubscribe;
  return { observer, unsubscribe };
}

// 測試中途失敗也要收乾淨：observer 還掛著時有 5 分鐘的「資料過期」計時器、查詢有 7 天的回收計時器，
// 不收掉 Jest 會等到計時器結束才離開（先停止觀察，再清掉查詢＝清掉回收計時器）
afterEach(() => {
  stopObserving?.();
  stopObserving = null;
  client?.clear();
  client = null;
  setVenueRepositoryForTesting(null);
});

describe('找攤位：換條件取消舊請求，同一時間只有 1 個請求', () => {
  it('換條件：舊請求被取消，只剩新條件的請求在跑；結果是新條件的', async () => {
    const fake = fakeRepository();
    setVenueRepositoryForTesting(fake.repo);
    const { observer, unsubscribe } = start({ weekday: 6 });
    await settle();
    expect(fake.calls).toHaveLength(1);
    expect(fake.inFlight()).toHaveLength(1);

    observer.setOptions(options({ weekday: 6, maxDailyFee: 1000 }));
    await settle();
    expect(fake.calls).toHaveLength(2);
    expect(fake.calls[0].signal.aborted).toBe(true);
    expect(fake.inFlight()).toEqual([fake.calls[1]]);
    expect(fake.calls[1].filters).toMatchObject({ weekday: 6, maxDailyFee: 1000 });

    fake.calls[1].respond(rows(3, 'new'));
    await settle();
    expect(observer.getCurrentResult().data?.pages).toEqual([rows(3, 'new')]);
    expect(fake.inFlight()).toEqual([]);
    unsubscribe();
  });

  it('快速連換 5 次條件：前 4 個都被取消，任何時候都只有 1 個在跑', async () => {
    const fake = fakeRepository();
    setVenueRepositoryForTesting(fake.repo);
    const { observer, unsubscribe } = start({});
    await settle();
    const steps: FindVenuesFilters[] = [{ weekday: 1 }, { weekday: 2 }, { weekday: 3 }, { weekday: 3, recruitingOnly: true }];
    for (const f of steps) {
      observer.setOptions(options(f));
      await settle();
      expect(fake.inFlight()).toHaveLength(1);
    }
    expect(fake.calls).toHaveLength(5);
    expect(fake.calls.slice(0, 4).every((c) => c.signal.aborted)).toBe(true);
    expect(fake.inFlight()).toEqual([fake.calls[4]]);
    expect(fake.calls[4].filters).toMatchObject({ weekday: 3, recruitingOnly: true });
    unsubscribe();
  });

  it('載入下一頁時換條件：下一頁的請求也被取消（不會晚一步把舊條件的第二頁接上來）', async () => {
    const fake = fakeRepository();
    setVenueRepositoryForTesting(fake.repo);
    const { observer, unsubscribe } = start({ weekday: 6 });
    await settle();
    fake.calls[0].respond(rows(FIND_PAGE_SIZE, 'p1'));
    await settle();
    expect(observer.getCurrentResult().hasNextPage).toBe(true);

    void observer.fetchNextPage();
    await settle();
    expect(fake.calls).toHaveLength(2);
    expect(fake.calls[1].page).toEqual({ limit: FIND_PAGE_SIZE, offset: FIND_PAGE_SIZE });

    observer.setOptions(options({ weekday: 7 }));
    await settle();
    expect(fake.calls[1].signal.aborted).toBe(true);
    expect(fake.inFlight()).toEqual([fake.calls[2]]);
    expect(fake.calls[2].page).toEqual({ limit: FIND_PAGE_SIZE, offset: 0 });
    unsubscribe();
  });

  it('離開畫面（沒有人在看）：還在跑的請求被取消', async () => {
    const fake = fakeRepository();
    setVenueRepositoryForTesting(fake.repo);
    const { unsubscribe } = start({ maxDailyFee: 500 });
    await settle();
    expect(fake.inFlight()).toHaveLength(1);
    unsubscribe();
    await settle();
    expect(fake.calls[0].signal.aborted).toBe(true);
    expect(fake.inFlight()).toEqual([]);
  });

  it('換回剛才的條件（快取裡還新鮮）：直接用快取，不再發請求', async () => {
    const fake = fakeRepository();
    setVenueRepositoryForTesting(fake.repo);
    const { observer, unsubscribe } = start({ weekday: 6 });
    await settle();
    fake.calls[0].respond(rows(2, 'sat'));
    await settle();

    observer.setOptions(options({ weekday: 7 }));
    await settle();
    fake.calls[1].respond(rows(1, 'sun'));
    await settle();

    observer.setOptions(options({ weekday: 6 }));
    await settle();
    expect(fake.calls).toHaveLength(2);
    expect(observer.getCurrentResult().data?.pages).toEqual([rows(2, 'sat')]);
    unsubscribe();
  });
});
