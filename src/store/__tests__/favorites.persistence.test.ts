/**
 * 收藏的持久化行為（對抗式審查 ADV-01、ADV-01c、ADV-05 的回歸測試）。
 *
 * 以「啟動 App」為單位測：每次 launch() 都重新載入 store 模組（等於重開 App），
 * 底下的 expo-sqlite 換成同一個記憶體假資料庫，可以注入讀取失敗、寫入失敗、讀取延遲。
 * 斷言只看「重開後收藏還在不在」與畫面看得到的狀態，不綁定儲存的實作細節。
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

type Row = { snapshot: string; saved_at: string };

/** 同時認得 kv 表與 favorites 表的最小假 SQLite（變數名以 mock 開頭，jest.mock 才能引用） */
const mockSqlite = {
  kv: new Map<string, string>(),
  favorites: new Map<string, Row>(),
  failReads: false,
  failWrites: false,
  readDelayMs: 0,
  writes: [] as string[],
  reset() {
    this.kv.clear();
    this.favorites.clear();
    this.failReads = false;
    this.failWrites = false;
    this.readDelayMs = 0;
    this.writes = [];
  },
};

jest.mock('expo-sqlite', () => {
  const delay = async () => {
    if (mockSqlite.readDelayMs > 0) await new Promise((r) => setTimeout(r, mockSqlite.readDelayMs));
  };
  const db = {
    async execAsync() {},
    async getFirstAsync(sql: string, params: unknown[]) {
      await delay();
      if (mockSqlite.failReads) throw new Error('SQLITE_BUSY: database is locked');
      if (/\bFROM kv\b/i.test(sql)) {
        const value = mockSqlite.kv.get(String(params[0]));
        return value == null ? null : { value };
      }
      throw new Error(`假資料庫不認得：${sql}`);
    },
    async getAllAsync(sql: string) {
      await delay();
      if (mockSqlite.failReads) throw new Error('SQLITE_BUSY: database is locked');
      if (/\bFROM favorites\b/i.test(sql)) {
        return [...mockSqlite.favorites.entries()].map(([venue_id, r]) => ({ venue_id, ...r }));
      }
      throw new Error(`假資料庫不認得：${sql}`);
    },
    async runAsync(sql: string, params: unknown[] = []) {
      if (mockSqlite.failWrites) throw new Error('SQLITE_IOERR: disk I/O error');
      mockSqlite.writes.push(sql);
      if (/^DELETE FROM kv\b/i.test(sql)) mockSqlite.kv.delete(String(params[0]));
      else if (/^INSERT INTO kv\b/i.test(sql)) mockSqlite.kv.set(String(params[0]), String(params[1]));
      else if (/^DELETE FROM favorites WHERE/i.test(sql)) mockSqlite.favorites.delete(String(params[0]));
      else if (/^DELETE FROM favorites/i.test(sql)) mockSqlite.favorites.clear();
      else if (/^INSERT OR IGNORE INTO favorites\b/i.test(sql)) {
        if (!mockSqlite.favorites.has(String(params[0]))) {
          mockSqlite.favorites.set(String(params[0]), { snapshot: String(params[1]), saved_at: String(params[2]) });
        }
      } else if (/^INSERT INTO favorites\b/i.test(sql)) {
        mockSqlite.favorites.set(String(params[0]), { snapshot: String(params[1]), saved_at: String(params[2]) });
      } else throw new Error(`假資料庫不認得：${sql}`);
      return { changes: 1, lastInsertRowId: 0 };
    },
  };
  return { openDatabaseAsync: async () => db };
});

// 重試照樣 3 次，但不真的等待 100／200／400ms
jest.mock('@/lib/retry', () => {
  const actual = jest.requireActual<typeof import('@/lib/retry')>('@/lib/retry');
  return {
    ...actual,
    withRetry: <T,>(fn: () => Promise<T>, opts: import('@/lib/retry').RetryOptions = {}) =>
      actual.withRetry(fn, { ...opts, sleep: async () => undefined }),
  };
});

type StoreModule = typeof import('@/store/favorites');
type Store = StoreModule['useFavoritesStore'];

const LEGACY_KEY = 'vendorlife.favorites.v1';

function venue(id: string) {
  return { id, name: `場地 ${id}`, countyName: '臺中市', districtName: '北區', isDemo: true };
}

/** 舊版（zustand persist v1）存在 kv 表裡的格式：已安裝 App 的使用者手機上就是這樣 */
function seedLegacy(ids: string[]) {
  const items = ids.map((id, i) => ({ ...venue(id), addedAt: new Date(Date.UTC(2026, 10, 1, 0, i)).toISOString() }));
  mockSqlite.kv.set(LEGACY_KEY, JSON.stringify({ state: { items }, version: 1 }));
}

/** 讓排隊中的非同步工作（hydrate、寫入）跑完 */
async function settle(ms = 0) {
  for (let i = 0; i < 30; i += 1) await new Promise((r) => setTimeout(r, ms));
}

/** 重開 App：重新載入 store 模組，等開機讀取完成 */
async function launch(): Promise<Store> {
  let mod!: StoreModule;
  jest.isolateModules(() => {
    mod = jest.requireActual<StoreModule>('@/store/favorites');
  });
  await settle();
  return mod.useFavoritesStore;
}

const ids = (s: Store) => s.getState().items.map((f) => f.id);
const range = (n: number, prefix = 'old') => Array.from({ length: n }, (_, i) => `${prefix}-${i + 1}`);

beforeEach(() => {
  mockSqlite.reset();
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  jest.restoreAllMocks();
});

describe('ADV-01：讀取失敗或開機讀取未完成時，收藏不得被覆蓋', () => {
  it('(a) 讀取一直失敗時按收藏：重開 App 後原本 30 筆仍在', async () => {
    const old = range(30);
    seedLegacy(old);
    mockSqlite.failReads = true;

    const first = await launch();
    expect(first.getState().items).toHaveLength(0);
    first.getState().toggle(venue('new-1'));
    await settle();

    mockSqlite.failReads = false;
    const second = await launch();
    expect(ids(second)).toEqual(expect.arrayContaining(old));
  });

  it('(a) 讀取失敗會讓畫面知道「收藏暫時無法讀取」，不是顯示成「還沒有收藏」', async () => {
    seedLegacy(range(3));
    mockSqlite.failReads = true;
    const store = await launch();
    expect(store.getState().status).toBe('error');
    expect(store.getState().notice?.kind).toBe('load_failed');

    // 讀取恢復後重試即可讀到
    mockSqlite.failReads = false;
    await store.getState().hydrate();
    expect(store.getState().status).toBe('ready');
    expect(ids(store)).toHaveLength(3);
  });

  it('(b) 開機讀取完成前就按收藏：記憶體與重開後都保有原本的收藏', async () => {
    const old = range(3);
    seedLegacy(old);
    mockSqlite.readDelayMs = 20;

    let mod!: StoreModule;
    jest.isolateModules(() => {
      mod = jest.requireActual<StoreModule>('@/store/favorites');
    });
    const store = mod.useFavoritesStore;
    store.getState().toggle(venue('new-1')); // 冷啟動後立刻按
    await settle(5);
    expect(ids(store)).toEqual(expect.arrayContaining(old));

    mockSqlite.readDelayMs = 0;
    const again = await launch();
    expect(ids(again)).toEqual(expect.arrayContaining(old));
  });
});

describe('ADV-01c：寫入失敗要讓使用者知道，不能顯示「已收藏」', () => {
  it('寫入重試後仍失敗 → 收藏狀態還原，並顯示規格文字', async () => {
    const store = await launch();
    mockSqlite.failWrites = true;

    store.getState().toggle(venue('v-1'));
    await settle();

    expect(ids(store)).not.toContain('v-1');
    expect(store.getState().notice?.kind).toBe('save_failed');
    expect(store.getState().notice?.message).toBe('收藏沒有存成功，請再試一次');

    mockSqlite.failWrites = false;
    const again = await launch();
    expect(ids(again)).not.toContain('v-1');
  });

  it('移除寫入失敗 → 收藏還原（資料庫裡本來就還在）', async () => {
    const store = await launch();
    store.getState().toggle(venue('v-1'));
    await settle();
    mockSqlite.failWrites = true;
    store.getState().remove('v-1');
    await settle();
    expect(ids(store)).toEqual(['v-1']);
    expect(store.getState().notice?.kind).toBe('save_failed');
  });
});

describe('ADV-05：收藏上限 200 筆（APP_SPEC §4.7）', () => {
  it('第 201 筆不加入並提示上限；重開後仍是 200 筆', async () => {
    const store = await launch();
    const results = range(250, 'v').map((id) => store.getState().toggle(venue(id)));
    await settle();
    expect(store.getState().items).toHaveLength(200);
    expect(results.slice(0, 200).every(Boolean)).toBe(true);
    expect(results.slice(200).some(Boolean)).toBe(false);
    expect(store.getState().notice?.kind).toBe('limit_reached');

    const again = await launch();
    expect(again.getState().items).toHaveLength(200);
  });
});

describe('正常情況', () => {
  it('加入、移除都會留到下次開啟；新到舊排序', async () => {
    const store = await launch();
    store.getState().toggle(venue('a'));
    await settle(2);
    store.getState().toggle(venue('b'));
    await settle();
    expect(ids(await launch())).toEqual(['b', 'a']);

    const s2 = await launch();
    s2.getState().remove('a');
    await settle();
    expect(ids(await launch())).toEqual(['b']);
  });

  it('舊版（v1）收藏在第一次開啟時搬進新格式，之後不會復活已移除的項目', async () => {
    seedLegacy(['x', 'y']);
    const store = await launch();
    expect(ids(store).sort()).toEqual(['x', 'y']);
    store.getState().remove('x');
    await settle();
    expect(ids(await launch())).toEqual(['y']);
  });
});
