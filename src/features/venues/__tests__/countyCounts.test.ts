/**
 * 縣市件數（首頁、縣市頁、找攤位共用的 useCountyCounts）什麼時候重抓。
 *
 * 首頁選時段、縣市摘要卡讀的各時段件數（sessionCounts）是 2026-12-26 才有的欄位；手機裡舊版 App 存的那一份沒有。
 * 全域設定是 5 分鐘內不重抓，照舊的話剛更新 App 的人選「夜市」會一直看到「場地數未取得」。
 *
 * 專案沒有元件測試工具：用 TanStack 的 QueryObserver 跑 hook 用的同一組選項＋App 的 QueryClient 設定
 * （同 bboxQuery.test.ts）。
 */
import { afterEach, describe, expect, it } from '@jest/globals';
import { QueryObserver, type QueryClient } from '@tanstack/react-query';

import { countyCountsQueryOptions } from '@/features/venues/hooks';
import { STALE_TIME_MS, createQueryClient } from '@/services/query/queryClient';
import { setVenueRepositoryForTesting, type VenueRepository } from '@/services/repositories';
import type { CountyVenueCount } from '@/types/domain';

const FRESH: CountyVenueCount[] = [
  { countyCode: '66000', venueCount: 13, sessionCounts: { night_market: 3 } },
  { countyCode: '63000', venueCount: 4, sessionCounts: {} },
];
const MINUTE = 60_000;

let client: QueryClient | null = null;
let stopObserving: (() => void) | null = null;

/** 關掉首頁：observer 與查詢的回收計時器（7 天）都收掉，不然 Jest 結束不了 */
function closeHome() {
  stopObserving?.();
  stopObserving = null;
  client?.clear();
  client = null;
  setVenueRepositoryForTesting(null);
}

afterEach(closeHome);

/** 打開首頁：手機裡有一份 ageMs 前的件數（cached），伺服器回 answer。回傳送了幾個請求、畫面拿到什麼 */
async function openHome(cached: CountyVenueCount[] | undefined, ageMs: number, answer: () => Promise<CountyVenueCount[]>) {
  closeHome();
  let requests = 0;
  setVenueRepositoryForTesting({
    countsByCounty: () => {
      requests += 1;
      return answer();
    },
  } as unknown as VenueRepository);
  client = createQueryClient({ auth: null });
  const options = countyCountsQueryOptions();
  if (cached) client.setQueryData(options.queryKey, cached, { updatedAt: Date.now() - ageMs });
  const observer = new QueryObserver(client, options);
  stopObserving = observer.subscribe(() => undefined);
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  return { requests, data: observer.getCurrentResult().data };
}

const ok = async () => FRESH;
const withoutSessionCounts = (rows: CountyVenueCount[]) =>
  rows.map(({ countyCode, venueCount }): CountyVenueCount => ({ countyCode, venueCount }));

describe('縣市件數什麼時候重抓', () => {
  it('手機裡沒有：抓一次', async () => {
    expect(await openHome(undefined, 0, ok)).toEqual({ requests: 1, data: FRESH });
  });

  it('有各時段件數的快取：5 分鐘內不重抓（換頁、選時段都不送請求），超過才重抓', async () => {
    expect((await openHome(FRESH, MINUTE, ok)).requests).toBe(0);
    expect((await openHome(FRESH, STALE_TIME_MS + MINUTE, ok)).requests).toBe(1);
  });

  it('舊版 App 存的快取（沒有各時段件數）：還不到 5 分鐘也馬上重抓；只有一個縣市缺也一樣', async () => {
    expect(await openHome(withoutSessionCounts(FRESH), MINUTE, ok)).toEqual({ requests: 1, data: FRESH });
    expect((await openHome([FRESH[0], ...withoutSessionCounts([FRESH[1]])], MINUTE, ok)).requests).toBe(1);
  });

  it('重抓失敗：留著舊的件數（標記、chip 照常），不會變成沒有資料', async () => {
    const old = withoutSessionCounts(FRESH);
    // 4xx 不重試，馬上失敗
    const fail = () => Promise.reject(Object.assign(new Error('Bad Request'), { status: 400 }));
    expect(await openHome(old, MINUTE, fail)).toEqual({ requests: 1, data: old });
  });

  it('存進手機（meta.persist）：離線打開 App 首頁還是有件數', () => {
    expect(countyCountsQueryOptions().meta).toEqual({ persist: true });
  });
});
