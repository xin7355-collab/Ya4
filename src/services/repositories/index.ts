/**
 * Repository 選擇器：設定了 EXPO_PUBLIC_SUPABASE_URL（與 ANON_KEY）就用 Supabase，否則用示意資料。
 * 示意資料也看連線狀態（onlineManager，ADR-0016 §4）：網頁預覽離線時一樣讀不到，畫面與 e2e 才看得到離線狀態。
 */
import { onlineManager } from '@tanstack/react-query';

import { getSupabase, isSupabaseConfigured } from '@/services/supabase/client';
import type { DataMode } from '@/types/domain';

import { MockVenueRepository } from './mock';
import { SupabaseVenueRepository } from './supabase';
import type { VenueRepository } from './types';

export type { VenueRepository } from './types';

let instance: VenueRepository | null = null;

export function getVenueRepository(): VenueRepository {
  if (!instance) {
    const sb = getSupabase();
    instance = sb
      ? new SupabaseVenueRepository(sb)
      : new MockVenueRepository({ isOnline: () => onlineManager.isOnline() });
  }
  return instance;
}

export const dataMode: DataMode = isSupabaseConfigured ? 'supabase' : 'mock';

/** 測試用：替換 repository */
export function setVenueRepositoryForTesting(repo: VenueRepository | null): void {
  instance = repo;
}
