/**
 * Repository 選擇器：設定了 EXPO_PUBLIC_SUPABASE_URL（與 ANON_KEY）就用 Supabase，否則用示意資料。
 * 示意資料也看連線狀態（onlineManager，ADR-0016 §4）：網頁預覽離線時一樣讀不到，畫面與 e2e 才看得到離線狀態。
 * 示意資料模式＋e2e 放了 __VENDORLIFE_REQUESTS_E2E__ 時，每次呼叫記一筆給測試數（requestLog.ts）；正式模式不看。
 */
import { onlineManager } from '@tanstack/react-query';

import { getSupabase, isSupabaseConfigured } from '@/services/supabase/client';
import type { DataMode } from '@/types/domain';

import { MockVenueRepository } from './mock';
import { readRequestLogHook, withRequestLog } from './requestLog';
import { SupabaseVenueRepository } from './supabase';
import type { VenueRepository } from './types';

export type { VenueRepository } from './types';

let instance: VenueRepository | null = null;

export function getVenueRepository(): VenueRepository {
  if (!instance) {
    const sb = getSupabase();
    if (sb) {
      instance = new SupabaseVenueRepository(sb);
    } else {
      const mock = new MockVenueRepository({ isOnline: () => onlineManager.isOnline() });
      const log = readRequestLogHook();
      instance = log ? withRequestLog<VenueRepository>(mock, log) : mock;
    }
  }
  return instance;
}

export const dataMode: DataMode = isSupabaseConfigured ? 'supabase' : 'mock';

/** 測試用：替換 repository */
export function setVenueRepositoryForTesting(repo: VenueRepository | null): void {
  instance = repo;
}
