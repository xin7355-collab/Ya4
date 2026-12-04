/**
 * 連線狀態：有沒有網路。這裡是不依賴 React 與 expo-network 的部分（方便測試）；
 * App 用的實體在 src/services/network/，畫面用 src/hooks/useIsOnline.ts。
 *
 * 為什麼要自己管（ADR-0016）：TanStack Query 預設只聽網頁的 online／offline 事件，iPhone 上永遠當作有網路——
 * 飛航模式時每個查詢都重試 3 次（約 7 秒）才失敗；手上有快取時重新整理失敗也沒有任何提示。
 *
 * 判斷原則：只有系統明確回報「沒連線」或「連不到網際網路」才算離線；不確定（還沒查到、欄位是空的、查詢失敗）
 * 一律當作有網路。偵測錯了頂多少一條橫幅，不會因此擋下明明送得出去的請求。
 */

/** expo-network 的 NetworkState 裡用到的兩個欄位（網頁版兩個都來自 navigator.onLine） */
export interface NetworkStateLike {
  isConnected?: boolean | null;
  isInternetReachable?: boolean | null;
}

export function isOfflineState(state: NetworkStateLike | null | undefined): boolean {
  return state?.isConnected === false || state?.isInternetReachable === false;
}

export interface ConnectivityDeps {
  /** 查一次目前狀態（expo-network 的 getNetworkStateAsync） */
  getState(): Promise<NetworkStateLike | null | undefined>;
  /** 狀態改變時呼叫 listener（expo-network 的 addNetworkStateListener）；回傳取消訂閱 */
  subscribe(listener: (state: NetworkStateLike) => void): () => void;
}

export interface Connectivity {
  /** 開始監聽（App 啟動時一次；重複呼叫沒有作用） */
  start(): void;
  isOnline(): boolean;
  /** 有沒有網路變了才通知；回傳取消訂閱 */
  subscribe(listener: () => void): () => void;
  /** 重查一次（橫幅的「重試」）；回傳查完之後有沒有網路 */
  refresh(): Promise<boolean>;
}

export function createConnectivity(deps: ConnectivityDeps): Connectivity {
  let online = true;
  let started = false;
  // 每收到一次狀態就 +1。查詢是非同步的：查詢送出後才收到的事件比查詢結果新，查詢結果不能蓋掉它
  // （例：剛開 App 時查詢還沒回來，系統已經通知「斷線了」）
  let version = 0;
  const listeners = new Set<() => void>();

  const set = (next: boolean) => {
    if (next === online) return;
    online = next;
    // 先複製：通知途中有畫面取消訂閱也不會漏掉其他畫面
    for (const listener of [...listeners]) listener();
  };

  const query = async (): Promise<boolean> => {
    const asked = ++version;
    try {
      const state = await deps.getState();
      if (asked === version) set(!isOfflineState(state));
    } catch {
      // 查不到狀態：維持原狀，不要因為「查詢失敗」就當作離線
    }
    return online;
  };

  return {
    start() {
      if (started) return;
      started = true;
      deps.subscribe((state) => {
        version += 1;
        set(!isOfflineState(state));
      });
      void query();
    },
    isOnline: () => online,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    refresh: query,
  };
}
