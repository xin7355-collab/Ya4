/**
 * 找攤位的定位狀態：
 * - 進入畫面時只「查詢」權限，不跳系統視窗；已授權才取得位置（距離 chip 才出現）
 * - 使用者按「使用我的位置」才請求權限；拒絕後不再自動詢問，距離 chip 隱藏並顯示小提示
 * - 座標由 location service 回傳時已四捨五入到小數 3 位
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import {
  getCurrentLocation,
  getLocationPermission,
  type Coords,
} from '@/services/location';

export type FindLocationStatus =
  | 'checking'
  | 'undetermined'
  | 'locating'
  | 'granted'
  | 'denied'
  | 'blocked'
  | 'outside'
  | 'error'
  | 'unavailable';

export function useFindLocation() {
  const [status, setStatus] = useState<FindLocationStatus>('checking');
  const [coords, setCoords] = useState<Pick<Coords, 'lng' | 'lat'> | null>(null);
  const mounted = useRef(true);

  const locate = useCallback(async () => {
    setStatus('locating');
    const res = await getCurrentLocation();
    if (!mounted.current) return;
    switch (res.status) {
      case 'granted':
        setCoords({ lng: res.coords.lng, lat: res.coords.lat });
        setStatus('granted');
        break;
      case 'denied':
        setCoords(null);
        setStatus(res.canAskAgain ? 'denied' : 'blocked');
        break;
      case 'outside_taiwan':
        setCoords(null);
        setStatus('outside');
        break;
      default:
        setCoords(null);
        setStatus('error');
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    getLocationPermission().then((p) => {
      if (!mounted.current) return;
      if (p === 'granted') {
        void locate();
      } else {
        setStatus(p);
      }
    });
    return () => {
      mounted.current = false;
    };
  }, [locate]);

  return { status, coords, locate };
}
