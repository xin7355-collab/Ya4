/**
 * 「附近」：取得定位（前景權限）→ repository.nearby。
 * 拒絕權限或不在台灣時回傳說明文字，不中斷其他功能。
 */
import { useCallback, useState } from 'react';

import { useNearbyVenues } from '@/features/venues/hooks';
import { LOCATION_MESSAGES, getCurrentLocation, type Coords } from '@/services/location';

export const NEARBY_RADIUS_M = 10000;

export type NearbyStatus = 'idle' | 'locating' | 'ready' | 'denied' | 'outside' | 'error';

export function useNearby(radiusM = NEARBY_RADIUS_M) {
  const [status, setStatus] = useState<NearbyStatus>('idle');
  const [message, setMessage] = useState<string | null>(null);
  const [coords, setCoords] = useState<Coords | null>(null);
  const query = useNearbyVenues(coords, radiusM);

  const locate = useCallback(async () => {
    setStatus('locating');
    setMessage(null);
    const res = await getCurrentLocation();
    switch (res.status) {
      case 'granted':
        setCoords(res.coords);
        setStatus('ready');
        break;
      case 'denied':
        setStatus('denied');
        setMessage(res.canAskAgain ? LOCATION_MESSAGES.denied : LOCATION_MESSAGES.deniedPermanently);
        break;
      case 'outside_taiwan':
        setStatus('outside');
        setMessage(LOCATION_MESSAGES.outside);
        break;
      default:
        setStatus('error');
        setMessage(LOCATION_MESSAGES.error);
    }
  }, []);

  return { status, message, coords, locate, query };
}
