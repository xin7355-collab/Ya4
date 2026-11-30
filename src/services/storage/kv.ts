/**
 * 原生（iOS／Android）本機 key-value 儲存：expo-sqlite（Expo Go 內建）。
 *
 * 自建 kv 表＋開啟時 `PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;`，
 * 讀寫包 3 次指數退避重試（100 → 200 → 400ms）；仍失敗就放棄並記錄，App 照常運作。
 * 用於：TanStack Query 持久化（白名單）與收藏（Zustand）。不存登入 session、搜尋字、精確位置。
 *
 * 網頁版見 kv.web.ts（Metro 依平台副檔名自動選擇）。
 */
import { openDatabaseAsync } from 'expo-sqlite';

import { createSqliteKv, type KeyValueStore } from './kvCore';

export type { KeyValueStore } from './kvCore';

export const KV_DATABASE_NAME = 'vendorlife-kv.db';

export const kvStorage: KeyValueStore = createSqliteKv(() => openDatabaseAsync(KV_DATABASE_NAME));
