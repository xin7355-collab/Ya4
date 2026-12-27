/**
 * 本機 key-value 儲存的共用介面與 SQLite 實作核心（ADR-0006 §1）。
 *
 * - 原生：`kv.ts` 以 expo-sqlite 開啟資料庫後交給 `createSqliteKv`
 * - 網頁：`kv.web.ts` 用 localStorage（expo-sqlite 在網頁需要 wasm／SharedArrayBuffer）
 *
 * 這裡不直接 import expo-sqlite，只依賴最小的資料庫介面，方便 jest 用假資料庫測試。
 */
import { withRetry, type RetryOptions } from '@/lib/retry';

/**
 * TanStack persister 用的非同步儲存介面（**只給快取用**）。
 * 讀取失敗回傳 null，與「沒有這個 key」無法區分——對快取無妨（下次重抓），
 * 但對「只存在手機、無法復原」的資料是致命的：收藏請用 favoritesCore.ts（讀寫失敗會丟錯，ADV-01）。
 */
export interface KeyValueStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

/** createSqliteKv 需要的資料庫能力（expo-sqlite SQLiteDatabase 的子集） */
export interface KvDatabase {
  execAsync(source: string): Promise<void>;
  getFirstAsync<T>(source: string, params: (string | number | null)[]): Promise<T | null>;
  runAsync(source: string, params: (string | number | null)[]): Promise<unknown>;
}

/**
 * 開啟資料庫後立即執行：WAL（讀寫不互鎖）、busy_timeout 5 秒（被鎖住時等待而非立刻失敗），
 * 並建立自有的 kv 表（expo-sqlite/kv-store 無法先下 PRAGMA，所以不用它）。
 */
export const KV_INIT_SQL = [
  'PRAGMA journal_mode = WAL;',
  'PRAGMA busy_timeout = 5000;',
  'CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL, updated_at INTEGER NOT NULL);',
].join('\n');

/**
 * 原生本機資料庫的檔名：正式資料與示意資料各用一個檔（快取、收藏、統計設定都在裡面）。
 *
 * 為什麼要分開：iPhone 上的「示意資料版」（實機驗收用，ADR-0013 補充）和正式版是同一個 Expo Go 專案，
 * 本機儲存空間共用。共用同一個檔的話，示意場地的收藏會跑進正式版（正式資料查不到 → 全部標「已下架」），
 * 示意資料的快取也會在離線或剛開 App 時被正式版當成真的場地顯示。
 * 正式版的檔名維持原本的 `vendorlife-kv.db`：改名等於把使用者手機裡的收藏丟掉。
 */
export const LIVE_KV_DATABASE_NAME = 'vendorlife-kv.db';
export const DEMO_KV_DATABASE_NAME = 'vendorlife-kv-demo.db';

/** liveData：有沒有連正式資料（`isSupabaseConfigured`） */
export function kvDatabaseName(liveData: boolean): string {
  return liveData ? LIVE_KV_DATABASE_NAME : DEMO_KV_DATABASE_NAME;
}

export interface SqliteKvOptions extends RetryOptions {
  /**
   * 放棄時的記錄（預設 console.warn）。讀取放棄 → 回傳 null（當成沒有快取）；寫入放棄 → 略過。
   * 對快取來說 App 照常運作，只是下次啟動沒有快取；**不可**拿來存無法重抓的資料（見 KeyValueStore 說明）。
   */
  onGiveUp?: (op: 'get' | 'set' | 'remove', key: string, error: unknown) => void;
  now?: () => number;
}

export function createSqliteKv(openDb: () => Promise<KvDatabase>, opts: SqliteKvOptions = {}): KeyValueStore {
  let dbPromise: Promise<KvDatabase> | null = null;
  const now = opts.now ?? Date.now;
  const giveUp =
    opts.onGiveUp ??
    ((op: string, key: string, error: unknown) => {
      console.warn(`[kv] ${op} ${key} 失敗，已放棄：`, error instanceof Error ? error.message : error);
    });

  /** 開啟失敗時清掉快取的 promise，下一次重試會重新開啟 */
  const getDb = (): Promise<KvDatabase> => {
    if (!dbPromise) {
      dbPromise = (async () => {
        const db = await openDb();
        await db.execAsync(KV_INIT_SQL);
        return db;
      })().catch((e: unknown) => {
        dbPromise = null;
        throw e;
      });
    }
    return dbPromise;
  };

  const retry = <T>(fn: () => Promise<T>) => withRetry(fn, opts);

  return {
    async getItem(key) {
      try {
        const row = await retry(async () =>
          (await getDb()).getFirstAsync<{ value: string }>('SELECT value FROM kv WHERE key = ?', [key]),
        );
        return row?.value ?? null;
      } catch (e) {
        giveUp('get', key, e);
        return null;
      }
    },
    async setItem(key, value) {
      try {
        await retry(async () =>
          (await getDb()).runAsync(
            'INSERT INTO kv (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
            [key, value, now()],
          ),
        );
      } catch (e) {
        giveUp('set', key, e);
      }
    },
    async removeItem(key) {
      try {
        await retry(async () => (await getDb()).runAsync('DELETE FROM kv WHERE key = ?', [key]));
      } catch (e) {
        giveUp('remove', key, e);
      }
    },
  };
}

/** 最小的 Web Storage 介面（localStorage 的子集） */
export interface WebStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * 正式資料的網頁版每個 key 前面加的字。示意版（/Ya4/）和正式版（/Ya4/app/）是同一個網域，localStorage 共用，
 * 不分開的話，示意場地的收藏會跑進正式版、全部標「已下架」（和上面 kvDatabaseName 分兩個檔是同一個理由）。
 * 示意版維持原本的 key。
 */
export const LIVE_WEB_KEY_PREFIX = 'live:';

/** 包一層：讀寫時在 key 前面加字 */
export function withKeyPrefix(
  getStorage: () => WebStorageLike | null | undefined,
  prefix: string,
): () => WebStorageLike | null {
  return () => {
    const s = getStorage();
    if (!s) return null;
    return {
      getItem: (key) => s.getItem(prefix + key),
      setItem: (key, value) => s.setItem(prefix + key, value),
      removeItem: (key) => s.removeItem(prefix + key),
    };
  };
}

/**
 * localStorage 版（網頁）。私密瀏覽、容量已滿、被停用時一律吞掉錯誤：讀取回傳 null、寫入略過。
 */
export function createWebStorageKv(getStorage: () => WebStorageLike | null | undefined): KeyValueStore {
  const storage = (): WebStorageLike | null => {
    try {
      return getStorage() ?? null;
    } catch {
      return null;
    }
  };
  return {
    async getItem(key) {
      try {
        return storage()?.getItem(key) ?? null;
      } catch {
        return null;
      }
    },
    async setItem(key, value) {
      try {
        storage()?.setItem(key, value);
      } catch {
        // 容量已滿或被停用：放棄寫入，App 照常運作
      }
    },
    async removeItem(key) {
      try {
        storage()?.removeItem(key);
      } catch {
        // 同上
      }
    },
  };
}
