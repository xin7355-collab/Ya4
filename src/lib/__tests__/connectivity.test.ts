import { describe, expect, it } from '@jest/globals';

import { createConnectivity, isOfflineState, type NetworkStateLike } from '@/lib/connectivity';

/** 手動控制的 expo-network：getState 由測試決定何時回來，事件由 emit 送出 */
function fakeNetwork() {
  const pending: { resolve: (s: NetworkStateLike | null | undefined) => void; reject: (e: unknown) => void }[] = [];
  let listener: ((s: NetworkStateLike) => void) | null = null;
  let subscribeCalls = 0;
  return {
    deps: {
      getState: () =>
        new Promise<NetworkStateLike | null | undefined>((resolve, reject) => {
          pending.push({ resolve, reject });
        }),
      subscribe: (fn: (s: NetworkStateLike) => void) => {
        subscribeCalls += 1;
        listener = fn;
        return () => {
          listener = null;
        };
      },
    },
    /** 讓第 i 個 getState 回來 */
    answer: async (i: number, state: NetworkStateLike | null | undefined) => {
      pending[i].resolve(state);
      await Promise.resolve();
      await Promise.resolve();
    },
    fail: async (i: number) => {
      pending[i].reject(new Error('native module unavailable'));
      await Promise.resolve();
      await Promise.resolve();
    },
    emit: (state: NetworkStateLike) => listener?.(state),
    get asked() {
      return pending.length;
    },
    get subscribeCalls() {
      return subscribeCalls;
    },
  };
}

const OFFLINE: NetworkStateLike = { isConnected: false, isInternetReachable: false };
const ONLINE: NetworkStateLike = { isConnected: true, isInternetReachable: true };

describe('isOfflineState：只有明確回報沒網路才算離線', () => {
  it.each<[string, NetworkStateLike | null | undefined, boolean]>([
    ['沒連線', { isConnected: false, isInternetReachable: false }, true],
    ['有連線但連不到網際網路（Android 驗證失敗、需要登入的 Wi-Fi）', { isConnected: true, isInternetReachable: false }, true],
    ['只回報沒連線', { isConnected: false }, true],
    ['有網路', { isConnected: true, isInternetReachable: true }, false],
    ['連線中、網際網路還不確定（null）', { isConnected: true, isInternetReachable: null }, false],
    ['欄位都沒有（還沒查到）', {}, false],
    ['null', null, false],
    ['undefined（jest 的原生模組模擬就是這樣）', undefined, false],
  ])('%s → %s', (_label, state, offline) => {
    expect(isOfflineState(state)).toBe(offline);
  });
});

describe('createConnectivity', () => {
  it('還沒開始、還沒查到時當作有網路', () => {
    const net = fakeNetwork();
    const c = createConnectivity(net.deps);
    expect(c.isOnline()).toBe(true);
    c.start();
    expect(c.isOnline()).toBe(true);
  });

  it('開始時查一次目前狀態；離線就通知', async () => {
    const net = fakeNetwork();
    const c = createConnectivity(net.deps);
    let calls = 0;
    c.subscribe(() => (calls += 1));
    c.start();
    expect(net.asked).toBe(1);
    await net.answer(0, OFFLINE);
    expect(c.isOnline()).toBe(false);
    expect(calls).toBe(1);
  });

  it('start 重複呼叫只訂閱一次、只查一次', () => {
    const net = fakeNetwork();
    const c = createConnectivity(net.deps);
    c.start();
    c.start();
    expect(net.subscribeCalls).toBe(1);
    expect(net.asked).toBe(1);
  });

  it('事件比一開始的查詢結果新：查詢晚回來也不能蓋掉事件', async () => {
    const net = fakeNetwork();
    const c = createConnectivity(net.deps);
    c.start();
    net.emit(OFFLINE); // 查詢還沒回來，系統先通知斷線
    expect(c.isOnline()).toBe(false);
    await net.answer(0, ONLINE); // 這是斷線前的舊狀態
    expect(c.isOnline()).toBe(false);
  });

  it('狀態沒變不通知（同樣的事件連續來兩次）', () => {
    const net = fakeNetwork();
    const c = createConnectivity(net.deps);
    let calls = 0;
    c.subscribe(() => (calls += 1));
    c.start();
    net.emit(OFFLINE);
    net.emit(OFFLINE);
    net.emit({ isConnected: false });
    expect(calls).toBe(1);
    net.emit(ONLINE);
    expect(calls).toBe(2);
    expect(c.isOnline()).toBe(true);
  });

  it('查詢失敗（原生模組不可用）：維持原狀，不當作離線', async () => {
    const net = fakeNetwork();
    const c = createConnectivity(net.deps);
    c.start();
    await net.fail(0);
    expect(c.isOnline()).toBe(true);
    net.emit(OFFLINE);
    const refreshed = c.refresh();
    await net.fail(1);
    expect(await refreshed).toBe(false);
    expect(c.isOnline()).toBe(false);
  });

  it('refresh：重查一次並回傳結果（「重試」按鈕）', async () => {
    const net = fakeNetwork();
    const c = createConnectivity(net.deps);
    c.start();
    await net.answer(0, OFFLINE);
    const refreshed = c.refresh();
    await net.answer(1, ONLINE);
    expect(await refreshed).toBe(true);
    expect(c.isOnline()).toBe(true);
  });

  it('refresh 途中收到事件：以事件為準', async () => {
    const net = fakeNetwork();
    const c = createConnectivity(net.deps);
    c.start();
    await net.answer(0, ONLINE);
    const refreshed = c.refresh();
    net.emit(OFFLINE);
    await net.answer(1, ONLINE);
    expect(await refreshed).toBe(false);
    expect(c.isOnline()).toBe(false);
  });

  it('取消訂閱後不再通知；通知途中取消也不會漏掉其他訂閱者', () => {
    const net = fakeNetwork();
    const c = createConnectivity(net.deps);
    const seen: string[] = [];
    const stopA = c.subscribe(() => {
      seen.push('a');
      stopA();
    });
    c.subscribe(() => seen.push('b'));
    c.start();
    net.emit(OFFLINE);
    net.emit(ONLINE);
    expect(seen).toEqual(['a', 'b', 'b']);
  });
});
