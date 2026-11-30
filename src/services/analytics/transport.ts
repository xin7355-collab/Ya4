/**
 * 埋點的送出方式：
 * - createRpcTransport：正式環境，呼叫 Supabase RPC `track_events`（錯誤以 RepositoryError 丟出，交給 apiError 分類）。
 * - createCaptureTransport：只給 e2e 用。示意資料模式（沒有 Supabase）下，若測試在頁面載入前放了
 *   `globalThis.__VENDORLIFE_ANALYTICS_E2E__ = { sent: [] }`，就把「本來要送出的參數」複製一份放進 sent，
 *   **不連任何網路**。正式（Supabase）模式不看這個全域變數。這讓 e2e 可以檢查真正會送出的內容
 *   （批次、白名單、沒有座標與搜尋字），不需要真的後端。
 */
import type { SupabaseClient } from '@supabase/supabase-js';

import type { AnalyticsSnapshot, AnalyticsTransport } from './tracker';
import type { TrackEventsPayload } from '@/lib/analyticsEvents';
import { unwrap } from '@/services/repositories/supabase';

export const TRACK_EVENTS_RPC = 'track_events';

export function createRpcTransport(sb: SupabaseClient): AnalyticsTransport {
  return async (payload) => {
    const res = await sb.rpc(TRACK_EVENTS_RPC, payload);
    unwrap<number>(res, '送出使用統計');
  };
}

export const E2E_HOOK_KEY = '__VENDORLIFE_ANALYTICS_E2E__';

/** e2e 在頁面載入前放進 globalThis 的物件；App 會補上 flush／state 讓測試呼叫 */
export interface AnalyticsE2EHook {
  sent: TrackEventsPayload[];
  flush?: () => Promise<void>;
  state?: () => AnalyticsSnapshot;
}

export function readE2EHook(): AnalyticsE2EHook | null {
  const h = (globalThis as Record<string, unknown>)[E2E_HOOK_KEY];
  if (!h || typeof h !== 'object' || !Array.isArray((h as { sent?: unknown }).sent)) return null;
  return h as AnalyticsE2EHook;
}

export function createCaptureTransport(hook: AnalyticsE2EHook): AnalyticsTransport {
  return async (payload) => {
    // 深拷貝：測試看到的是當下要送出的內容，之後佇列怎麼變都不影響
    hook.sent.push(JSON.parse(JSON.stringify(payload)) as TrackEventsPayload);
  };
}
