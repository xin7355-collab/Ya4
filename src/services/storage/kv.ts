/**
 * 原生（iOS／Android）本機儲存：expo-sqlite（Expo Go 內建），同一個資料庫檔、兩種用途、兩套規則：
 *
 * - `kvStorage`（快取）：自建 kv 表＋開啟時 `PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;`，
 *   讀寫包 3 次指數退避重試（100 → 200 → 400ms）；仍失敗就放棄並記錄（讀取回 null＝沒有快取），App 照常運作。
 *   只給 TanStack Query 持久化（白名單）用。
 * - `favoritesStorage`（收藏，只存在這支手機）：favorites 表一個場地一列；同樣 3 次重試，
 *   但**讀寫失敗都丟錯**，不會把「讀不到」當成「沒有收藏」（ADV-01，見 favoritesCore.ts）。
 *
 * 不存登入 session、搜尋字、精確位置。expo-sqlite 對同名資料庫預設共用同一條連線。
 * 正式資料與示意資料用不同的檔（kvCore.ts `kvDatabaseName`）：iPhone 上的示意資料版與正式版共用儲存空間。
 * 網頁版見 kv.web.ts（Metro 依平台副檔名自動選擇）。
 */
import { openDatabaseAsync } from 'expo-sqlite';

import { isSupabaseConfigured } from '@/services/supabase/config';

import { createSqliteFavorites, type FavoritesStorage } from './favoritesCore';
import { createSqliteKv, kvDatabaseName, type KeyValueStore } from './kvCore';

export type { KeyValueStore } from './kvCore';
export type { FavoritesStorage } from './favoritesCore';

export const KV_DATABASE_NAME = kvDatabaseName(isSupabaseConfigured);

export const kvStorage: KeyValueStore = createSqliteKv(() => openDatabaseAsync(KV_DATABASE_NAME));

export const favoritesStorage: FavoritesStorage = createSqliteFavorites(() => openDatabaseAsync(KV_DATABASE_NAME));
