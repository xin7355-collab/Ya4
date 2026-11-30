/**
 * 收藏的本機儲存（ADR-0006 §1；對抗式審查 ADV-01）。
 *
 * 與 kvCore 的快取刻意分開，規則不同：
 * - **讀取失敗一律丟錯**，絕不回傳空清單。快取讀不到只是「沒有快取」；收藏讀不到若當成「沒有收藏」，
 *   下一次寫入就會把手機上唯一的一份資料覆蓋掉（收藏只存在這支手機，無法復原）。
 * - **一個場地一列**：加入／移除只動那一列（SQLite INSERT／DELETE），任何一次寫入都不可能抹掉其他收藏。
 * - 寫入失敗（重試 3 次後）也丟錯，交給 store 還原畫面並顯示「收藏沒有存成功，請再試一次」（APP_SPEC §4.7）。
 *
 * 舊版（zustand persist，整包 JSON 存在 kv 表的 `vendorlife.favorites.v1`）在第一次開啟時搬進新格式，
 * 搬完才刪舊資料；搬移中途失敗下次會重來（INSERT OR IGNORE，不會重複）。
 *
 * 這裡不直接 import expo-sqlite，只依賴最小的資料庫介面，方便 jest 用假資料庫測試。
 */
import { withRetry, type RetryOptions } from '@/lib/retry';

import { KV_INIT_SQL, type KvDatabase, type WebStorageLike } from './kvCore';

/** 存進手機的收藏快照（離線也能列出：場地名、縣市、區名；APP_SPEC §4.7） */
export interface FavoriteRecord {
  id: string;
  name: string;
  countyName: string;
  districtName: string;
  isDemo: boolean;
  /** 加入時間（ISO） */
  addedAt: string;
}

export interface FavoritesStorage {
  /** 全部收藏（新到舊）。讀取失敗丟錯，不得回傳空陣列代替 */
  list(): Promise<FavoriteRecord[]>;
  /** 新增或更新一筆（只動這一列） */
  put(item: FavoriteRecord): Promise<void>;
  /** 移除一筆（只動這一列） */
  remove(id: string): Promise<void>;
  /** 全部移除 */
  clear(): Promise<void>;
}

/** createSqliteFavorites 需要的資料庫能力（expo-sqlite SQLiteDatabase 的子集） */
export interface FavoritesDatabase extends KvDatabase {
  getAllAsync<T>(source: string, params: (string | number | null)[]): Promise<T[]>;
}

/** 舊版收藏在 kv 表裡的 key（zustand persist） */
export const LEGACY_FAVORITES_KEY = 'vendorlife.favorites.v1';
/** 網頁版（localStorage）的 key：整份清單一個 key，但每次寫入都以「目前存著的內容」為基礎，只改一筆 */
export const WEB_FAVORITES_KEY = 'vendorlife.favorites.v2';

export const FAVORITES_INIT_SQL = [
  KV_INIT_SQL,
  'CREATE TABLE IF NOT EXISTS favorites (venue_id TEXT PRIMARY KEY NOT NULL, snapshot TEXT NOT NULL, saved_at TEXT NOT NULL);',
].join('\n');

const SQL_LIST = 'SELECT venue_id, snapshot, saved_at FROM favorites ORDER BY saved_at DESC';
const SQL_PUT =
  'INSERT INTO favorites (venue_id, snapshot, saved_at) VALUES (?, ?, ?) ON CONFLICT(venue_id) DO UPDATE SET snapshot = excluded.snapshot, saved_at = excluded.saved_at';
const SQL_IMPORT = 'INSERT OR IGNORE INTO favorites (venue_id, snapshot, saved_at) VALUES (?, ?, ?)';
const SQL_REMOVE = 'DELETE FROM favorites WHERE venue_id = ?';
const SQL_CLEAR = 'DELETE FROM favorites';
const SQL_LEGACY_GET = 'SELECT value FROM kv WHERE key = ?';
const SQL_LEGACY_DELETE = 'DELETE FROM kv WHERE key = ?';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** 不信任儲存內容：欄位不完整的列略過（不讓一筆壞資料拖垮整份清單） */
export function toFavoriteRecord(v: unknown): FavoriteRecord | null {
  if (!isRecord(v) || typeof v.id !== 'string' || v.id.length === 0) return null;
  return {
    id: v.id,
    name: typeof v.name === 'string' ? v.name : '',
    countyName: typeof v.countyName === 'string' ? v.countyName : '',
    districtName: typeof v.districtName === 'string' ? v.districtName : '',
    isDemo: v.isDemo === true,
    addedAt: typeof v.addedAt === 'string' ? v.addedAt : '',
  };
}

/** 新到舊（ISO 字串可直接比較）；同一時間保留原順序 */
export function sortNewestFirst(items: FavoriteRecord[]): FavoriteRecord[] {
  return [...items].sort((a, b) => (a.addedAt < b.addedAt ? 1 : a.addedAt > b.addedAt ? -1 : 0));
}

/**
 * 解析舊版 zustand persist 的 JSON：`{ state: { items: [...] }, version: 1 }`。
 * 格式不對回傳 null（呼叫端保留舊資料，不刪除）。
 */
export function parseLegacyFavorites(json: string): FavoriteRecord[] | null {
  try {
    const parsed: unknown = JSON.parse(json);
    const items = isRecord(parsed) && isRecord(parsed.state) ? parsed.state.items : undefined;
    if (!Array.isArray(items)) return null;
    return items.map(toFavoriteRecord).filter((r): r is FavoriteRecord => r !== null);
  } catch {
    return null;
  }
}

function snapshotOf(item: FavoriteRecord): string {
  const { id: _id, addedAt: _addedAt, ...snapshot } = item;
  return JSON.stringify(snapshot);
}

export interface FavoritesStorageOptions extends RetryOptions {
  /** 記錄（預設 console.warn）；只印 key 與錯誤訊息，不印收藏內容 */
  log?: (message: string, error?: unknown) => void;
}

const defaultLog = (message: string, error?: unknown) => {
  console.warn(`[favorites] ${message}`, error instanceof Error ? error.message : (error ?? ''));
};

/** SQLite 版（iOS／Android）：favorites 表一個場地一列，與 kv 快取共用同一個資料庫檔 */
export function createSqliteFavorites(
  openDb: () => Promise<FavoritesDatabase>,
  opts: FavoritesStorageOptions = {},
): FavoritesStorage {
  const log = opts.log ?? defaultLog;
  const retry = <T>(fn: () => Promise<T>) => withRetry(fn, opts);
  let dbPromise: Promise<FavoritesDatabase> | null = null;

  /** 第一次開啟時把舊版整包 JSON 搬成一列一筆；搬完才刪舊資料 */
  const migrateLegacy = async (db: FavoritesDatabase) => {
    const legacy = await db.getFirstAsync<{ value: string }>(SQL_LEGACY_GET, [LEGACY_FAVORITES_KEY]);
    if (!legacy) return;
    const items = parseLegacyFavorites(legacy.value);
    if (!items) {
      // 格式壞掉：不刪（保留給之後修復），也不擋住新收藏
      log(`${LEGACY_FAVORITES_KEY} 格式無法解析，已略過搬移`);
      return;
    }
    for (const item of items) {
      await db.runAsync(SQL_IMPORT, [item.id, snapshotOf(item), item.addedAt]);
    }
    await db.runAsync(SQL_LEGACY_DELETE, [LEGACY_FAVORITES_KEY]);
  };

  /**
   * 開啟或搬移失敗時清掉快取的 promise，下一次重試（或使用者按「重試」）會重來。
   * 每個公開操作把「開啟＋執行」整段包一次重試（與 kvCore 相同），不在裡面再巢狀重試。
   */
  const getDb = (): Promise<FavoritesDatabase> => {
    if (!dbPromise) {
      dbPromise = (async () => {
        const db = await openDb();
        await db.execAsync(FAVORITES_INIT_SQL);
        await migrateLegacy(db);
        return db;
      })().catch((e: unknown) => {
        dbPromise = null;
        throw e;
      });
    }
    return dbPromise;
  };

  return {
    async list() {
      const rows = await retry(async () =>
        (await getDb()).getAllAsync<{ venue_id: string; snapshot: string; saved_at: string }>(SQL_LIST, []),
      );
      const items: FavoriteRecord[] = [];
      for (const row of rows) {
        let snapshot: unknown;
        try {
          snapshot = JSON.parse(row.snapshot);
        } catch {
          snapshot = {};
          log(`收藏 ${row.venue_id} 的快照無法解析，只保留 id`);
        }
        const record = toFavoriteRecord({ ...(isRecord(snapshot) ? snapshot : {}), id: row.venue_id, addedAt: row.saved_at });
        if (record) items.push(record);
      }
      return sortNewestFirst(items);
    },
    async put(item) {
      await retry(async () => (await getDb()).runAsync(SQL_PUT, [item.id, snapshotOf(item), item.addedAt]));
    },
    async remove(id) {
      await retry(async () => (await getDb()).runAsync(SQL_REMOVE, [id]));
    },
    async clear() {
      await retry(async () => (await getDb()).runAsync(SQL_CLEAR, []));
    },
  };
}

/**
 * localStorage 版（網頁）。整份清單存在一個 key，但每次寫入都「讀出目前存著的內容 → 只改一筆 → 寫回」，
 * 而且整段是同步的（同一個分頁內不會被其他寫入插隊），所以不會用記憶體裡不完整的清單覆蓋。
 * localStorage 不能用、或內容損毀時丟錯（不當成沒有收藏）。
 */
export function createWebFavorites(getStorage: () => WebStorageLike | null | undefined): FavoritesStorage {
  const storage = (): WebStorageLike => {
    let s: WebStorageLike | null | undefined;
    try {
      s = getStorage();
    } catch (e) {
      throw new Error(`無法使用 localStorage：${e instanceof Error ? e.message : String(e)}`);
    }
    if (!s) throw new Error('這個瀏覽器無法使用 localStorage');
    return s;
  };

  const readAll = (s: WebStorageLike): FavoriteRecord[] => {
    const current = s.getItem(WEB_FAVORITES_KEY);
    if (current != null) {
      const parsed: unknown = JSON.parse(current); // 損毀 → 丟錯，不覆蓋
      if (!Array.isArray(parsed)) throw new Error(`${WEB_FAVORITES_KEY} 格式不正確`);
      return parsed.map(toFavoriteRecord).filter((r): r is FavoriteRecord => r !== null);
    }
    const legacy = s.getItem(LEGACY_FAVORITES_KEY);
    if (legacy == null) return [];
    const items = parseLegacyFavorites(legacy);
    if (!items) throw new Error(`${LEGACY_FAVORITES_KEY} 格式無法解析`);
    // 搬移：先寫新格式，成功後才刪舊的
    s.setItem(WEB_FAVORITES_KEY, JSON.stringify(items));
    s.removeItem(LEGACY_FAVORITES_KEY);
    return items;
  };

  const update = (fn: (items: FavoriteRecord[]) => FavoriteRecord[]) => {
    const s = storage();
    s.setItem(WEB_FAVORITES_KEY, JSON.stringify(fn(readAll(s))));
  };

  return {
    async list() {
      return sortNewestFirst(readAll(storage()));
    },
    async put(item) {
      update((items) => [item, ...items.filter((f) => f.id !== item.id)]);
    },
    async remove(id) {
      update((items) => items.filter((f) => f.id !== id));
    },
    async clear() {
      update(() => []);
    },
  };
}
