/**
 * 定位（expo-location，只申請前景權限）。拒絕或失敗時不拋錯，回傳狀態讓 UI 顯示說明。
 *
 * 隱私（CLAUDE.md §6、ADR-0006 §6）：回傳給畫面的座標已四捨五入到小數 3 位（約 100 公尺），
 * 之後送往伺服器、當 query key 都用這個值；精確位置不離開這支手機、不儲存。
 */
import * as Location from 'expo-location';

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

export const LOCATION_MESSAGES = {
  denied: '沒有定位權限。可以到「設定 → 隱私權與安全性 → 定位服務」開啟，或直接在地圖上點選縣市。',
  deniedPermanently: '定位權限已關閉，請到系統設定開啟「攤販人生」的定位權限。',
  outside: '目前位置不在台灣範圍內，改用地圖或搜尋找場地。',
  error: '暫時無法取得位置，請稍後再試，或直接在地圖上點選縣市。',
} as const;
