/**
 * 改行政區讀選項的查詢：重新打開畫面、或在成功畫面按「改行政區」時，不能拿快取裡上次的選項來改
 * （ADR-0014 補充二十一的上線後審查修正）。
 *
 * 專案沒有元件測試工具，直接用 TanStack 的 QueryObserver 跑 useVenueDistrictOptions 用的同一組選項
 * （venueDistrictQueryOptions）＋App 的 QueryClient 設定：getOptimisticResult＝第一次畫面（useQuery 也是這樣算的），
 * subscribe＝畫面掛上去、unsubscribe＝離開畫面；畫面該顯示什麼交給畫面用的同一個 districtLoadView。
 *
 * 防的是：
 * - 打開過改行政區、離開後改了位置（或按了「位置沒錯」），再打開時清單直接用快取裡上次的選項：
 *   附近的區是照舊位置列的，版本號是舊的，送出一定被擋下、說被別人改過（PT409）。
 * - 成功畫面按「改行政區」重新讀失敗時，悄悄拿改之前的選項（舊版本號）給人選。
 * - 30 秒內再打開（快取還沒過期）不重讀，畫面就一直停在載入中（refetchOnMount: 'always'）。
 */
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { QueryObserver, type QueryClient, type QueryObserverResult } from '@tanstack/react-query';

import { ADMIN_QUERY_KEY, venueDistrictQueryOptions } from '@/features/admin/useAdmin';
import { AdminApiError } from '@/lib/adminError';
import { districtLoadView, type VenueDistrictOptions } from '@/lib/adminVenueDistrict';
import { createQueryClient } from '@/services/query/queryClient';

interface Call {
  venueId: string;
  signal: AbortSignal | undefined;
  respond: (o: VenueDistrictOptions) => void;
  fail: (e: unknown) => void;
}

// jest.mock 會被提到檔案最上面；factory 只能用 mock 開頭的變數，而且要等函式真的被呼叫時才讀（模組載入時不讀）
const mockCalls: Call[] = [];

// 管理查詢只在設定了 Supabase 時啟用；測試不連線，讀選項換成等測試回應的假函式
jest.mock('@/services/supabase/client', () => ({ isSupabaseConfigured: true, getSupabase: () => null }));
jest.mock('@/services/admin/adminApi', () => ({
  ...jest.requireActual<object>('@/services/admin/adminApi'),
  getVenueDistrictOptions: (venueId: string, signal?: AbortSignal) =>
    new Promise<VenueDistrictOptions>((resolve, reject) => {
      mockCalls.push({ venueId, signal, respond: resolve, fail: reject });
    }),
}));

const VID = '5f0c7a8e-2b1d-4c3e-9a6f-1e2d3c4b5a69';
/** 查詢層只看 id 與版本號 */
const optionsAt = (version: number) => ({ id: VID, version }) as VenueDistrictOptions;
const notFound = new AdminApiError('找不到這個場地', 404, 'PT404', '找不到這個場地。');
const denied = new AdminApiError('權限不足', 403, '42501', null);

/** 等 TanStack 把排好的工作做完（通知與 fetch 都排在下一輪） */
async function settle() {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}
/** 回應前等幾毫秒：真的網路一定比上一次讀到的時間晚，測試跑太快時同一毫秒會分不出先後 */
const later = () => new Promise((resolve) => setTimeout(resolve, 5));

let client: QueryClient | null = null;
let stopObserving: (() => void) | null = null;

/** 第一次畫面記下 since（這一輪開始時快取裡的選項是什麼時候讀到的），然後掛上畫面 */
function openScreen(c: QueryClient) {
  const options = venueDistrictQueryOptions(VID, true);
  const observer = new QueryObserver(c, options);
  const defaulted = c.defaultQueryOptions(options);
  defaulted._optimisticResults = 'optimistic';
  const first = observer.getOptimisticResult(defaulted);
  stopObserving = observer.subscribe(() => undefined);
  return { observer, first, since: first.dataUpdatedAt };
}

const viewOf = (r: QueryObserverResult<VenueDistrictOptions>, since: number) =>
  districtLoadView({
    since,
    updatedAt: r.dataUpdatedAt,
    hasData: r.data !== undefined,
    fetching: r.isFetching,
    error: r.error,
  });

/** 上次打開時讀到版本 5 就離開了（快取還在，沒有人在看） */
async function visitedBefore(c: QueryClient) {
  const { observer } = openScreen(c);
  await settle();
  mockCalls[0].respond(optionsAt(5));
  await settle();
  expect(observer.getCurrentResult().data?.version).toBe(5);
  stopObserving?.();
  stopObserving = null;
  await later();
}

// 測試中途失敗也要收乾淨：observer 還掛著時有「資料過期」計時器、查詢有 24 小時的回收計時器
afterEach(() => {
  stopObserving?.();
  stopObserving = null;
  client?.clear();
  client = null;
  mockCalls.length = 0;
});

describe('改行政區：只用這一輪讀到的選項', () => {
  it('離開後改了位置再打開：快取裡上次的選項不給選；重讀到新的版本號才給', async () => {
    client = createQueryClient({ auth: null });
    await visitedBefore(client);
    // 改位置成功：管理寫入之後重新整理（這時改行政區的畫面沒開，只標成過期、不重讀）
    await client.invalidateQueries({ queryKey: ADMIN_QUERY_KEY });
    expect(mockCalls).toHaveLength(1);

    const { observer, first, since } = openScreen(client);
    expect(first.data?.version).toBe(5);
    expect(viewOf(first, since)).toBe('loading');
    await settle();
    expect(mockCalls).toHaveLength(2);
    expect(mockCalls[1].signal).toBeDefined();
    expect(viewOf(observer.getCurrentResult(), since)).toBe('loading');

    mockCalls[1].respond(optionsAt(6));
    await settle();
    const r = observer.getCurrentResult();
    expect(viewOf(r, since)).toBe('editor');
    expect(r.data?.version).toBe(6);
  });

  it('30 秒內再打開（快取還沒過期、中間沒有寫入）：一樣重讀，讀到才給選（不會一直停在載入中）', async () => {
    client = createQueryClient({ auth: null });
    await visitedBefore(client);

    const { observer, first, since } = openScreen(client);
    expect(first.isStale).toBe(false);
    expect(viewOf(first, since)).toBe('loading');
    await settle();
    expect(mockCalls).toHaveLength(2);

    mockCalls[1].respond(optionsAt(5));
    await settle();
    expect(viewOf(observer.getCurrentResult(), since)).toBe('editor');
  });

  it('第一次打開（沒有快取）：讀到之前載入中，讀到之後給選', async () => {
    client = createQueryClient({ auth: null });
    const { observer, first, since } = openScreen(client);
    expect(since).toBe(0);
    expect(viewOf(first, since)).toBe('loading');
    await settle();
    expect(mockCalls).toHaveLength(1);
    expect(mockCalls[0].venueId).toBe(VID);

    mockCalls[0].respond(optionsAt(3));
    await settle();
    expect(viewOf(observer.getCurrentResult(), since)).toBe('editor');
  });

  it('再打開時讀取失敗：給錯誤或找不到，不退回快取裡上次的選項', async () => {
    client = createQueryClient({ auth: null });
    await visitedBefore(client);
    await client.invalidateQueries({ queryKey: ADMIN_QUERY_KEY });

    const { observer, since } = openScreen(client);
    await settle();
    mockCalls[1].fail(denied);
    await settle();
    let r = observer.getCurrentResult();
    expect(r.data?.version).toBe(5);
    expect(viewOf(r, since)).toBe('error');

    // 按「重新載入」：重讀中顯示載入中；場地在這之間被刪除或合併 → 找不到這個場地
    void observer.refetch();
    await settle();
    expect(viewOf(observer.getCurrentResult(), since)).toBe('loading');
    mockCalls[2].fail(notFound);
    await settle();
    r = observer.getCurrentResult();
    expect(r.data?.version).toBe(5);
    expect(viewOf(r, since)).toBe('not_found');
  });

  it('這一輪讀到之後，背景重新整理失敗：留在清單（已經選的區不會不見）', async () => {
    client = createQueryClient({ auth: null });
    const { observer, since } = openScreen(client);
    await settle();
    mockCalls[0].respond(optionsAt(5));
    await settle();
    expect(viewOf(observer.getCurrentResult(), since)).toBe('editor');

    void observer.refetch();
    await settle();
    mockCalls[1].fail(denied);
    await settle();
    const r = observer.getCurrentResult();
    expect(r.isError).toBe(true);
    expect(viewOf(r, since)).toBe('editor');
  });

  it('成功畫面按「改行政區」：沿用改好之後已經在讀的那一個；讀失敗給錯誤，不拿改之前的版本號', async () => {
    client = createQueryClient({ auth: null });
    const { observer } = openScreen(client);
    await settle();
    mockCalls[0].respond(optionsAt(5));
    await settle();
    await later();

    // 送出改行政區成功：管理寫入之後重新整理（畫面還開著，立刻重讀）
    void client.invalidateQueries({ queryKey: ADMIN_QUERY_KEY });
    await settle();
    expect(mockCalls).toHaveLength(2);

    // 重讀還沒回來就按「改行政區」：新的一輪從按的時候開始（畫面的 onEditAgain）
    const since = observer.getCurrentResult().dataUpdatedAt;
    void observer.refetch({ cancelRefetch: false });
    await settle();
    expect(mockCalls).toHaveLength(2);
    expect(mockCalls[1].signal?.aborted).toBe(false);
    expect(viewOf(observer.getCurrentResult(), since)).toBe('loading');

    mockCalls[1].fail(denied);
    await settle();
    let r = observer.getCurrentResult();
    expect(r.data?.version).toBe(5);
    expect(viewOf(r, since)).toBe('error');

    void observer.refetch();
    await settle();
    await later();
    mockCalls[2].respond(optionsAt(6));
    await settle();
    r = observer.getCurrentResult();
    expect(viewOf(r, since)).toBe('editor');
    expect(r.data?.version).toBe(6);
  });

  it('成功畫面按「改行政區」時，改好之後的重讀已經回來了：再讀一次才給選', async () => {
    client = createQueryClient({ auth: null });
    const { observer } = openScreen(client);
    await settle();
    mockCalls[0].respond(optionsAt(5));
    await settle();
    await later();
    void client.invalidateQueries({ queryKey: ADMIN_QUERY_KEY });
    await settle();
    mockCalls[1].respond(optionsAt(6));
    await settle();
    await later();

    const since = observer.getCurrentResult().dataUpdatedAt;
    void observer.refetch({ cancelRefetch: false });
    await settle();
    expect(mockCalls).toHaveLength(3);
    expect(viewOf(observer.getCurrentResult(), since)).toBe('loading');
    await later();
    mockCalls[2].respond(optionsAt(6));
    await settle();
    expect(viewOf(observer.getCurrentResult(), since)).toBe('editor');
  });
});
