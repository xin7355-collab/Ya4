/**
 * Repository 選擇器：設定了 EXPO_PUBLIC_SUPABASE_URL（與 ANON_KEY）就用 Supabase，否則用示意資料。
 */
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
    instance = sb ? new SupabaseVenueRepository(sb) : new MockVenueRepository();
  }
  return instance;
}

export const dataMode: DataMode = isSupabaseConfigured ? 'supabase' : 'mock';

/** 測試用：替換 repository */
export function setVenueRepositoryForTesting(repo: VenueRepository | null): void {
  instance = repo;
}
