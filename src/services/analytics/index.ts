/**
 * 匿名使用統計（ADR-0008）的進入點：畫面只用這裡的 track 系列函式與 hooks.ts。
 *
 * 什麼時候會真的送出：
 * - 有設定 Supabase（正式資料）且不是 __DEV__ → RPC track_events
 * - 示意資料模式＋e2e 測試放了 __VENDORLIFE_ANALYTICS_E2E__ → 只記在記憶體給測試檢查（不連網路）
 * - 其他（開發中、示意資料模式、jest）→ 完全不送，track() 直接略過
 * 使用者在「我的 → 本機資料」關閉「分享匿名使用統計」後也不送，並清空待送佇列。
 *
 * 單例在第一次使用時才建立（import 這個模組不會有副作用）。
 */
import Constants from 'expo-constants';
import { getRandomBytes, randomUUID } from 'expo-crypto';
import { Platform } from 'react-native';

import type { OutboundSurface, OutboundTarget, TrackEventsPayload } from '@/lib/analyticsEvents';
import { taipeiToday } from '@/lib/datetime';
import { requestQueue } from '@/lib/requestQueue';
import { kvStorage } from '@/services/storage/kv';
import { getSupabase } from '@/services/supabase/client';

import { createInstallIdStore } from './installIdStore';
import { createAnalyticsSettings } from './settings';
import { AnalyticsTracker, type AnalyticsTransport } from './tracker';
import { createCaptureTransport, createRpcTransport, readE2EHook } from './transport';

export type { AnalyticsEventInput } from '@/lib/analyticsEvents';
export { noteVenueSource, peekVenueSource } from './venueSource';
export type { AnalyticsSnapshot } from './tracker';

const APP_VERSION_RE = /^\d{1,3}\.\d{1,3}\.\d{1,3}$/;

/** UUID v4：expo-crypto 的 randomUUID；網頁非安全來源（http）沒有 crypto.randomUUID 時改用亂數位元組自己組 */
function newUuid(): string {
  try {
    return randomUUID();
  } catch {
    const b = getRandomBytes(16);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }
}

function platformOf(): TrackEventsPayload['p_platform'] | null {
  const os = Platform.OS;
  return os === 'ios' || os === 'android' || os === 'web' ? os : null;
}

let instance: AnalyticsTracker | null = null;

export function getAnalytics(): AnalyticsTracker {
  if (instance) return instance;
  const sb = getSupabase();
  const hook = sb ? null : readE2EHook();
  const platform = platformOf();
  let transport: AnalyticsTransport | null = null;
  if (platform && sb && !__DEV__) transport = createRpcTransport(sb);
  else if (platform && hook) transport = createCaptureTransport(hook);

  const version = Constants.expoConfig?.version ?? '';
  const tracker = new AnalyticsTracker({
    transport,
    requestQueue,
    installIds: createInstallIdStore(kvStorage, { newId: newUuid, today: () => taipeiToday(new Date()) }),
    settings: createAnalyticsSettings(kvStorage),
    platform: platform ?? 'web',
    appVersion: APP_VERSION_RE.test(version) ? version : '0.0.0',
    newId: newUuid,
  });
  if (hook) {
    hook.flush = () => tracker.flush('manual');
    hook.state = () => tracker.snapshot();
  }
  instance = tracker;
  return tracker;
}

/** 可行動點擊（北極星）：在呼叫 Linking.openURL **之前**送（打不開也算意圖） */
export function trackOutboundClick(venueId: string, target: OutboundTarget, surface: OutboundSurface): void {
  getAnalytics().track({ event: 'outbound_click', props: { venue_id: venueId, target_type: target, surface } });
}

export function trackFavoriteAdded(venueId: string): void {
  getAnalytics().track({ event: 'favorite_added', props: { venue_id: venueId } });
}

export function trackReportOpened(venueId: string | null, entry: 'venue_detail' | 'submit_tab'): void {
  getAnalytics().track({ event: 'report_opened', props: { venue_id: venueId, entry } });
}

export function track(e: Parameters<AnalyticsTracker['track']>[0]): void {
  getAnalytics().track(e);
}
