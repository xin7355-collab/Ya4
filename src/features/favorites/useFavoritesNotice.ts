/**
 * 把收藏 store 的 notice 變成目前畫面上的短暫訊息（APP_SPEC §4.7「收藏沒有存成功，請再試一次」）。
 *
 * - 只有「在前景」的畫面會取用：分頁切走後畫面仍掛著，不讓藏在後面的畫面把訊息吃掉。
 * - 取用後立刻 dismissNotice()：同一則訊息不會在下一個畫面又出現一次。
 * - 訊息保留 FAVORITES_FLASH_MS；同一句話連續出現也會重新計時（key 遞增）。
 * - 螢幕閱讀器：iOS 用 announceForAccessibility；Android 與網頁由訊息元件的 live region／role="alert" 念出
 *   （react-native-web 的 announceForAccessibility 是空函式）。
 * - 取用規則在 consumeFavoritesNotices（noticeConsumer.ts，有單元測試）：用 store 的 subscribe 在回呼裡 setState，
 *   而不是把 notice 讀成 props 再在 effect 本體同步 setState（react-hooks/set-state-in-effect）。
 */
import { useIsFocused } from 'expo-router';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';

import { useFavoritesStore } from '@/store/favorites';

import { consumeFavoritesNotices } from './noticeConsumer';
import { FAVORITES_FLASH_MS, type FavoritesFlash } from './presentation';

export interface FavoritesFlashState extends FavoritesFlash {
  /** 每次新訊息遞增，給畫面當 key（同一句話連續出現時重新渲染與計時） */
  key: number;
}

export function useFavoritesNotice(): FavoritesFlashState | null {
  const focused = useIsFocused();
  const [flash, setFlash] = useState<FavoritesFlashState | null>(null);

  useEffect(() => {
    if (!focused) return;
    return consumeFavoritesNotices(useFavoritesStore, (next) => {
      setFlash((prev) => ({ ...next, key: (prev?.key ?? 0) + 1 }));
      if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(next.message);
    });
  }, [focused]);

  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(null), FAVORITES_FLASH_MS);
    return () => clearTimeout(timer);
  }, [flash]);

  return flash;
}
