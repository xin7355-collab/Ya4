/**
 * 鄉鎮市區頁的地圖模式（APP_SPEC §4.3）：
 *   驗收「地圖拖動時同時最多 1 個 bbox 請求」、錯誤狀態「地圖查詢失敗 → 保留舊標記並提示『無法更新地圖範圍』」。
 *
 * 專案沒有元件測試工具：直接用 TanStack 的 QueryObserver 跑 useVenuesInBBox 用的同一組選項（venuesInBBoxQueryOptions）
 * ＋App 的 QueryClient 設定（重試規則同正式版）。observer.setOptions＝地圖停下來、回報了新的範圍
 * （VenueMap.native 已經防抖 400ms，src/lib/__tests__/debounce.test.ts）；每次結果變了都照 hook 的寫法
 * 算一次「上一次成功的標記」與要畫什麼（src/lib/bboxPins.ts），等於畫面每次重繪看到的東西。
 * 假的 repository 照正式版的行為：收到的 signal 被取消時以 AbortError 結束
 * （Supabase 版另有 bbox 只保留最新一個的保護，src/services/repositories/__tests__/supabase.test.ts）。
 */
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { QueryObserver, type QueryClient } from '@tanstack/react-query';

import { venuesInBBoxQueryOptions } from '@/features/venues/hooks';
import { bboxPinsView, nextLastGoodPins } from '@/lib/bboxPins';
import { BBOX_MAX_LIMIT, quantizeBBox } from '@/lib/geo';
import { createQueryClient } from '@/services/query/queryClient';
import { setVenueRepositoryForTesting, type VenueRepository } from '@/services/repositories';
import type { BBox, VenuePin } from '@/types/domain';

interface Call {
  bbox: BBox;
  limit: number | undefined;
  signal: AbortSignal;
  /** 伺服器回應了（成功或失敗） */
  answered: boolean;
  respond: (pins: VenuePin[]) => void;
  fail: (error: unknown) => void;
}

/** 假的 repository：每次 inBBox 記一筆、等測試回應；signal 被取消就以 AbortError 結束 */
function fakeRepository() {
  const calls: Call[] = [];
  const repo = {
    inBBox(bbox: BBox, opts?: { signal?: AbortSignal; limit?: number }) {
      const signal = opts?.signal;
      // 沒拿到 signal＝地圖換範圍時舊請求取消不了：直接讓測試失敗，訊息說清楚為什麼
      if (!signal) return Promise.reject(new Error('inBBox 沒有收到 signal：地圖換範圍時舊請求無法取消'));
      return new Promise<VenuePin[]>((resolve, reject) => {
        const call: Call = {
          bbox,
          limit: opts?.limit,
          signal,
          answered: false,
          respond: (pins) => {
            call.answered = true;
            resolve(pins);
          },
          fail: (error) => {
            call.answered = true;
            reject(error);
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

/** 假標記（只有 id，查詢層不看其他欄位） */
function pins(n: number, prefix: string): VenuePin[] {
  return Array.from({ length: n }, (_, i) => ({ id: `${prefix}-${i}` }) as VenuePin);
}

/**
 * 臺中市東區附近；dx 往東移。四個邊都落在小數 2 位格子的中間：±0.002 度內量化後一樣（同一個查詢鍵），
 * 0.05 度一定跨到別的格子（新的查詢鍵）。
 */
const box = (dx = 0): BBox => ({ minLng: 120.685 + dx, minLat: 24.135, maxLng: 120.705 + dx, maxLat: 24.155 });

/** 4xx：不重試，馬上失敗 */
const badRequest = () => Object.assign(new Error('Bad Request'), { status: 400 });
/** 5xx：照 App 的規則重試 3 次（1、2、4 秒）才失敗 */
const unavailable = () => Object.assign(new Error('Service Unavailable'), { status: 503 });

/** 等 TanStack 把排好的工作做完（通知與 fetch 都排在下一輪） */
async function settle() {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}

let client: QueryClient | null = null;
let stopObserving: (() => void) | null = null;

/**
 * 打開地圖模式。view()＝畫面這一刻要畫的標記與提示：結果每變一次（＝重繪一次）都照 hook 的規則更新
 * 「上一次成功的標記」，所以中途沒被看到的成功結果也會被記住（跟 hook 一樣）。
 */
function open(bbox: BBox | null) {
  client = createQueryClient({ auth: null });
  const observer = new QueryObserver(client, venuesInBBoxQueryOptions(bbox));
  let lastGood: readonly VenuePin[] | undefined;
  const view = () => {
    const result = observer.getCurrentResult();
    lastGood = nextLastGoodPins(result, lastGood);
    return bboxPinsView(result, lastGood);
  };
  const unsubscribe = observer.subscribe(() => {
    view();
  });
  stopObserving = unsubscribe;
  return { observer, view, unsubscribe, move: (b: BBox | null) => observer.setOptions(venuesInBBoxQueryOptions(b)) };
}

// 測試中途失敗也要收乾淨（observer 的過期計時器、查詢的回收計時器）
afterEach(() => {
  stopObserving?.();
  stopObserving = null;
  client?.clear();
  client = null;
  setVenueRepositoryForTesting(null);
  jest.useRealTimers();
});

describe('地圖拖動：同時最多 1 個 bbox 請求', () => {
  it('連續停下 5 次、每次都換了範圍：前 4 個請求都被取消，任何時候只有 1 個在跑；最後畫的是最後一個範圍', async () => {
    const fake = fakeRepository();
    setVenueRepositoryForTesting(fake.repo);
    const { move, view, unsubscribe } = open(box(0));
    await settle();
    expect(fake.inFlight()).toHaveLength(1);

    for (let i = 1; i <= 4; i += 1) {
      move(box(i * 0.05));
      await settle();
      expect(fake.inFlight()).toHaveLength(1);
    }
    expect(fake.calls).toHaveLength(5);
    expect(fake.calls.slice(0, 4).every((c) => c.signal.aborted)).toBe(true);
    expect(fake.inFlight()).toEqual([fake.calls[4]]);
    // 查詢範圍是量化（往外取整到小數 2 位）後的可視範圍；一次最多 300 筆（畫面再只畫 150 個）
    expect(fake.calls[4].bbox).toEqual(quantizeBBox(box(0.2)));
    expect(fake.calls.every((c) => c.limit === BBOX_MAX_LIMIT)).toBe(true);

    fake.calls[4].respond(pins(3, 'last'));
    await settle();
    expect(view()).toEqual({ pins: pins(3, 'last'), updateFailed: false });
    expect(fake.inFlight()).toEqual([]);
    unsubscribe();
  });

  it('在同一格裡小幅移動（量化到小數 2 位後一樣）：查詢鍵不變，不發新請求', async () => {
    const fake = fakeRepository();
    setVenueRepositoryForTesting(fake.repo);
    const { move, view, unsubscribe } = open(box(0));
    await settle();
    fake.calls[0].respond(pins(2, 'a'));
    await settle();

    for (const dx of [0.001, 0.002, -0.001]) {
      expect(quantizeBBox(box(dx))).toEqual(quantizeBBox(box(0))); // 前提：真的在同一格
      move(box(dx));
      await settle();
    }
    expect(fake.calls).toHaveLength(1);
    expect(view()).toEqual({ pins: pins(2, 'a'), updateFailed: false });
    unsubscribe();
  });

  it('換範圍、還在查的時候：先留著上一個範圍的標記（不會一片空白），也不提示失敗', async () => {
    const fake = fakeRepository();
    setVenueRepositoryForTesting(fake.repo);
    const { observer, move, view, unsubscribe } = open(box(0));
    await settle();
    fake.calls[0].respond(pins(2, 'a'));
    await settle();

    move(box(0.05));
    await settle();
    expect(observer.getCurrentResult().isPlaceholderData).toBe(true);
    expect(view()).toEqual({ pins: pins(2, 'a'), updateFailed: false });

    fake.calls[1].respond(pins(4, 'b'));
    await settle();
    expect(view()).toEqual({ pins: pins(4, 'b'), updateFailed: false });
    unsubscribe();
  });

  it('離開地圖模式（範圍＝null）：還在跑的請求被取消，之後也不再發請求', async () => {
    const fake = fakeRepository();
    setVenueRepositoryForTesting(fake.repo);
    const { move, unsubscribe } = open(box(0));
    await settle();
    expect(fake.inFlight()).toHaveLength(1);

    move(null);
    await settle();
    expect(fake.calls[0].signal.aborted).toBe(true);
    expect(fake.inFlight()).toEqual([]);
    expect(fake.calls).toHaveLength(1);
    unsubscribe();
  });

  it('離開畫面：還在跑的請求被取消', async () => {
    const fake = fakeRepository();
    setVenueRepositoryForTesting(fake.repo);
    const { unsubscribe } = open(box(0));
    await settle();
    unsubscribe();
    await settle();
    expect(fake.calls[0].signal.aborted).toBe(true);
    expect(fake.inFlight()).toEqual([]);
  });

  it('移回剛才的範圍（快取還新鮮）：直接用快取，不再發請求', async () => {
    const fake = fakeRepository();
    setVenueRepositoryForTesting(fake.repo);
    const { move, view, unsubscribe } = open(box(0));
    await settle();
    fake.calls[0].respond(pins(2, 'a'));
    await settle();
    move(box(0.05));
    await settle();
    fake.calls[1].respond(pins(1, 'b'));
    await settle();

    move(box(0));
    await settle();
    expect(fake.calls).toHaveLength(2);
    expect(view()).toEqual({ pins: pins(2, 'a'), updateFailed: false });
    unsubscribe();
  });
});

describe('地圖範圍查詢失敗：保留舊標記並提示「無法更新地圖範圍」', () => {
  it('新範圍失敗：TanStack 的 data 變成 undefined，畫面仍畫上一次成功的標記並提示；重試成功後換成新範圍、提示消失', async () => {
    const fake = fakeRepository();
    setVenueRepositoryForTesting(fake.repo);
    const { observer, move, view, unsubscribe } = open(box(0));
    await settle();
    fake.calls[0].respond(pins(2, 'a'));
    await settle();

    move(box(0.05));
    await settle();
    fake.calls[1].fail(badRequest());
    await settle();
    // 前提（這就是要自己留標記的原因）：換了查詢鍵又失敗時沒有佔位資料
    expect(observer.getCurrentResult().isError).toBe(true);
    expect(observer.getCurrentResult().data).toBeUndefined();
    expect(view()).toEqual({ pins: pins(2, 'a'), updateFailed: true });

    // 按「重試」：查詢中先收起提示，標記照舊；只有 1 個請求在跑
    void observer.refetch();
    await settle();
    expect(fake.calls).toHaveLength(3);
    expect(fake.inFlight()).toEqual([fake.calls[2]]);
    expect(fake.calls[2].bbox).toEqual(quantizeBBox(box(0.05)));
    expect(view()).toEqual({ pins: pins(2, 'a'), updateFailed: false });

    fake.calls[2].respond(pins(5, 'b'));
    await settle();
    expect(view()).toEqual({ pins: pins(5, 'b'), updateFailed: false });
    unsubscribe();
  });

  it('重試也失敗：提示再出現，標記還是上一次成功的', async () => {
    const fake = fakeRepository();
    setVenueRepositoryForTesting(fake.repo);
    const { observer, move, view, unsubscribe } = open(box(0));
    await settle();
    fake.calls[0].respond(pins(2, 'a'));
    await settle();
    move(box(0.05));
    await settle();
    fake.calls[1].fail(badRequest());
    await settle();

    void observer.refetch();
    await settle();
    fake.calls[2].fail(badRequest());
    await settle();
    expect(view()).toEqual({ pins: pins(2, 'a'), updateFailed: true });
    unsubscribe();
  });

  it('伺服器 503：重試 3 次（1、2、4 秒）的期間一直畫著上一次的標記、不提示，也一直只有 1 個請求；都失敗才提示', async () => {
    jest.useFakeTimers();
    const tick = async (ms: number) => {
      await jest.advanceTimersByTimeAsync(ms);
    };
    const fake = fakeRepository();
    setVenueRepositoryForTesting(fake.repo);
    const { move, view, unsubscribe } = open(box(0));
    await tick(0);
    fake.calls[0].respond(pins(2, 'a'));
    await tick(0);

    move(box(0.05));
    await tick(0);
    for (const [i, delay] of [[1, 1000], [2, 2000], [3, 4000]] as const) {
      fake.calls[i].fail(unavailable());
      await tick(delay - 1);
      expect(fake.calls).toHaveLength(i + 1); // 還沒到重試時間
      expect(view()).toEqual({ pins: pins(2, 'a'), updateFailed: false });
      await tick(1);
      expect(fake.calls).toHaveLength(i + 2); // 重試送出
      expect(fake.inFlight()).toEqual([fake.calls[i + 1]]);
    }
    fake.calls[4].fail(unavailable());
    await tick(0);
    expect(view()).toEqual({ pins: pins(2, 'a'), updateFailed: true });
    await tick(60_000);
    expect(fake.calls).toHaveLength(5); // 用完 3 次重試就停，不會自己一直打
    unsubscribe();
  });

  it('第一次就失敗（從來沒成功過）：沒有標記可留，只提示', async () => {
    const fake = fakeRepository();
    setVenueRepositoryForTesting(fake.repo);
    const { view, unsubscribe } = open(box(0));
    await settle();
    fake.calls[0].fail(badRequest());
    await settle();
    expect(view()).toEqual({ pins: [], updateFailed: true });
    unsubscribe();
  });
});
