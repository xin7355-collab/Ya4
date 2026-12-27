/**
 * Repository 選擇器（哪一種見 src/services/dataSource.ts）：網頁版讀資料檔、有設定 Supabase 就讀資料庫，否則用示意資料。
 * 示意資料也看連線狀態（onlineManager，ADR-0016 §4）：網頁預覽離線時一樣讀不到，畫面與 e2e 才看得到離線狀態。
 * 示意資料模式＋e2e 放了 __VENDORLIFE_REQUESTS_E2E__ 時，每次呼叫記一筆給測試數（requestLog.ts）；正式模式不看。
 */
import { onlineManager } from '@tanstack/react-query';

import { dataFilesUrl } from '@/services/dataSource';
import { getSupabase } from '@/services/supabase/client';

import { DataFilesVenueRepository } from './dataFiles';
import { MockVenueRepository } from './mock';
import { readRequestLogHook, withRequestLog } from './requestLog';
import { SupabaseVenueRepository } from './supabase';
import type { RequestOptions, VenueRepository } from './types';

export { dataMode } from '@/services/dataSource';
export type { VenueRepository } from './types';

let instance: VenueRepository | null = null;

function createRepository(): VenueRepository {
  if (dataFilesUrl) return new DataFilesVenueRepository({ baseUrl: dataFilesUrl });
  const sb = getSupabase();
  if (sb) return new SupabaseVenueRepository(sb);
  const mock = new MockVenueRepository({ isOnline: () => onlineManager.isOnline() });
  const log = readRequestLogHook();
  return log ? withRequestLog<VenueRepository>(mock, log) : mock;
}

export function getVenueRepository(): VenueRepository {
  instance ??= createRepository();
  return instance;
}

/** 網頁版的資料是什麼時候整理的（毫秒）；其他版本是即時的，回 null */
export async function dataFilesGeneratedAt(opts?: RequestOptions): Promise<number | null> {
  const repo = getVenueRepository();
  return repo instanceof DataFilesVenueRepository ? repo.generatedAt(opts) : null;
}

/** 測試用：替換 repository */
export function setVenueRepositoryForTesting(repo: VenueRepository | null): void {
  instance = repo;
}
