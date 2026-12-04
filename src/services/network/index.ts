/**
 * 連線狀態（ADR-0016）：expo-network → src/lib/connectivity → TanStack Query 的 onlineManager。
 *
 * 為什麼要接：TanStack Query 只聽網頁的 online／offline 事件，手機上永遠當作有網路，
 * 飛航模式時每個查詢都重試 3 次（約 7 秒）才失敗，手上有舊資料時也不會有任何提示。
 * 接上之後：
 * - 離線時查詢不重試（queryClient.ts 的 retryQuery），畫面立刻顯示橫幅或「目前離線」。
 * - 恢復連線時，onlineManager 通知 QueryClient 重抓（refetchOnReconnect）。
 * - 畫面的 useIsOnline 讀的也是 onlineManager：橫幅、重試規則、Mock 資料層看的是同一個狀態。
 *
 * 只有系統明確回報沒網路才算離線（src/lib/connectivity.ts 的 isOfflineState）：偵測錯了頂多少一條橫幅，
 * 不會擋下送得出去的請求（查詢是 networkMode 'always'，離線也照送）。
 */
import { onlineManager } from '@tanstack/react-query';
import { addNetworkStateListener, getNetworkStateAsync } from 'expo-network';
import { AccessibilityInfo, Platform } from 'react-native';

import { createConnectivity, type Connectivity } from '@/lib/connectivity';

export const connectivity: Connectivity = createConnectivity({
  getState: () => getNetworkStateAsync(),
  subscribe: (listener) => {
    const subscription = addNetworkStateListener(listener);
    // jest 的原生模組模擬回傳 undefined；正式環境一定有 remove
    return () => subscription?.remove();
  },
});

/** 連線狀態改變時 VoiceOver 唸的話（DESIGN §5.10「出現時用 announceForAccessibility 唸出」） */
export const OFFLINE_ANNOUNCEMENT = '目前離線';
export const ONLINE_ANNOUNCEMENT = '已恢復連線';

/** 把連線狀態交給 onlineManager（取代它預設的 window 事件；網頁版 expo-network 聽的也是同一組事件） */
export function bindOnlineManager(
  manager: Pick<typeof onlineManager, 'setEventListener'>,
  source: Pick<Connectivity, 'start' | 'isOnline' | 'subscribe'>,
): void {
  manager.setEventListener((setOnline) => {
    source.start();
    setOnline(source.isOnline());
    return source.subscribe(() => setOnline(source.isOnline()));
  });
}

/** 連線狀態每改變一次唸一次；回傳取消訂閱 */
export function announceConnectivity(
  source: Pick<Connectivity, 'isOnline' | 'subscribe'>,
  announce: (text: string) => void,
): () => void {
  return source.subscribe(() => announce(source.isOnline() ? ONLINE_ANNOUNCEMENT : OFFLINE_ANNOUNCEMENT));
}

let started = false;

/**
 * App 啟動時呼叫一次（src/app/_layout.tsx 模組層級）。重複呼叫不會重複訂閱。
 * 只在 iOS 唸：VoiceOver 不支援 live region；Android 與網頁靠橫幅本身的 live region，兩邊都唸會唸兩次。
 * 全 App 只在這裡唸一次，不是每頁的橫幅各唸一次。
 */
export function startNetworkMonitoring(): void {
  if (started) return;
  started = true;
  bindOnlineManager(onlineManager, connectivity);
  if (Platform.OS === 'ios') {
    announceConnectivity(connectivity, (text) => AccessibilityInfo.announceForAccessibility(text));
  }
}
