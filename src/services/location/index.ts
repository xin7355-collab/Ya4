/**
 * 定位（expo-location，只申請前景權限）。拒絕或失敗時不拋錯，回傳狀態讓 UI 顯示說明。
 *
 * 隱私（CLAUDE.md §6、ADR-0006 §6）：回傳給畫面的座標已四捨五入到小數 3 位（約 100 公尺），
 * 之後送往伺服器、當 query key 都用這個值；精確位置不離開這支手機、不儲存。
 */
import * as Location from 'expo-location';

import { roundVenueCoord } from '@/lib/coordsInput';
import { isInTaiwanBounds, roundCoord } from '@/lib/geo';

export interface Coords {
  lng: number;
  lat: number;
  accuracyM: number | null;
}

export type LocationResult =
  | { status: 'granted'; coords: Coords }
  | { status: 'denied'; canAskAgain: boolean }
  | { status: 'outside_taiwan'; coords: Coords }
  | { status: 'error'; message: string };

/** 權限狀態（不跳出系統視窗） */
export type LocationPermission = 'granted' | 'undetermined' | 'denied' | 'blocked' | 'unavailable';

const LAST_KNOWN_MAX_AGE_MS = 5 * 60 * 1000;

/** 查詢目前的前景定位權限，不會跳出權限視窗 */
export async function getLocationPermission(): Promise<LocationPermission> {
  try {
    const perm = await Location.getForegroundPermissionsAsync();
    if (perm.status === 'granted') return 'granted';
    if (perm.status === 'undetermined') return 'undetermined';
    return perm.canAskAgain ? 'denied' : 'blocked';
  } catch {
    return 'unavailable';
  }
}

export async function getCurrentLocation(): Promise<LocationResult> {
  try {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== 'granted') {
      return { status: 'denied', canAskAgain: perm.canAskAgain };
    }
    let pos: Location.LocationObject | null = null;
    try {
      pos = await Location.getLastKnownPositionAsync({ maxAge: LAST_KNOWN_MAX_AGE_MS });
    } catch {
      pos = null; // 部分平台（網頁）不支援，改取即時位置
    }
    if (!pos) {
      pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    }
    const coords: Coords = {
      lng: roundCoord(pos.coords.longitude),
      lat: roundCoord(pos.coords.latitude),
      accuracyM: pos.coords.accuracy ?? null,
    };
    if (!isInTaiwanBounds(coords.lng, coords.lat)) return { status: 'outside_taiwan', coords };
    return { status: 'granted', coords };
  } catch (e) {
    return { status: 'error', message: e instanceof Error ? e.message : '無法取得位置' };
  }
}

export const PRECISE_LOCATION_MESSAGES = {
  timeout: '20 秒內沒有拿到定位（室內常收不到 GPS）。請到戶外再試，或直接在地圖上點選位置。',
  error: '暫時無法取得位置，請直接在地圖上點選位置。',
  denied: '沒有定位權限。可以到「設定 → 隱私權與安全性 → 定位服務」開啟，或直接在地圖上點選位置。',
  outside: '目前位置不在臺灣範圍內，請直接在地圖上點選位置。',
} as const;

/** 場地現場定位最多等多久（室內可能一直拿不到 GPS，不讓按鈕永遠轉圈） */
export const PRECISE_LOCATION_TIMEOUT_MS = 20_000;

/**
 * 管理員在場地現場按「用目前位置」（新增場地）：要公尺級精度，所以和上面的 getCurrentLocation 不同——
 * - 不四捨五入到小數 3 位：那條規則保護的是「使用者自己的位置」；這裡的座標就是場地公開的位置
 *   （存小數 6 位，見 src/lib/coordsInput.ts）。仍只申請前景權限、不在背景追蹤、不另外保存
 * - 不用 getLastKnownPositionAsync：上一次的位置可能是幾分鐘前在別的地方
 * - 最多等 20 秒，逾時回傳 error，畫面請管理員改用地圖選點
 */
export async function getPreciseLocation(timeoutMs = PRECISE_LOCATION_TIMEOUT_MS): Promise<LocationResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== 'granted') {
      return { status: 'denied', canAskAgain: perm.canAskAgain };
    }
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), timeoutMs);
    });
    const pos = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Highest }),
      timeout,
    ]);
    if (!pos) return { status: 'error', message: PRECISE_LOCATION_MESSAGES.timeout };
    const coords: Coords = {
      lng: roundVenueCoord(pos.coords.longitude),
      lat: roundVenueCoord(pos.coords.latitude),
      accuracyM: pos.coords.accuracy ?? null,
    };
    if (!isInTaiwanBounds(coords.lng, coords.lat)) return { status: 'outside_taiwan', coords };
    return { status: 'granted', coords };
  } catch {
    return { status: 'error', message: PRECISE_LOCATION_MESSAGES.error };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export const LOCATION_MESSAGES = {
  denied: '沒有定位權限。可以到「設定 → 隱私權與安全性 → 定位服務」開啟，或直接在地圖上點選縣市。',
  deniedPermanently: '定位權限已關閉，請到系統設定開啟「攤販人生」的定位權限。',
  outside: '目前位置不在台灣範圍內，改用地圖或搜尋找場地。',
  error: '暫時無法取得位置，請稍後再試，或直接在地圖上點選縣市。',
} as const;
