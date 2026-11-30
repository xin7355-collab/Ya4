import { describe, expect, it } from '@jest/globals';

import {
  FAVORITES_INIT_SQL,
  LEGACY_FAVORITES_KEY,
  WEB_FAVORITES_KEY,
  createSqliteFavorites,
  createWebFavorites,
  parseLegacyFavorites,
  type FavoriteRecord,
  type FavoritesDatabase,
} from '@/services/storage/favoritesCore';
import type { WebStorageLike } from '@/services/storage/kvCore';

const noSleep = async () => undefined;
const quiet = () => undefined;

function rec(id: string, addedAt = `2026-11-0${(id.length % 9) + 1}T00:00:00.000Z`): FavoriteRecord {
  return { id, name: `場地${id}`, countyName: '臺中市', districtName: '北區', isDemo: false, addedAt };
}

/** 記憶體假 SQLite：kv 表＋favorites 表，記錄每一個寫入語句；可指定讀／寫失敗次數 */
function fakeDb() {
  const kv = new Map<string, string>();
  const fav = new Map<string, { snapshot: string; saved_at: string }>();
  const writes: { sql: string; params: unknown[] }[] = [];
  const state = { failReads: 0, failWrites: 0, opens: 0, execs: [] as string[] };
  const db: FavoritesDatabase = {
    async execAsync(sql) {
      state.execs.push(sql);
    },
    async getFirstAsync<T>(_sql: string, params: (string | number | null)[]) {
      if (state.failReads > 0) {
        state.failReads -= 1;
        throw new Error('SQLITE_BUSY');
      }
      const v = kv.get(String(params[0]));
      return (v == null ? null : { value: v }) as T | null;
    },
    async getAllAsync<T>() {
      if (state.failReads > 0) {
        state.failReads -= 1;
        throw new Error('SQLITE_BUSY');
      }
      return [...fav.entries()].map(([venue_id, r]) => ({ venue_id, ...r })) as T[];
    },
    async runAsync(sql, params) {
      if (state.failWrites > 0) {
        state.failWrites -= 1;
        throw new Error('SQLITE_IOERR');
      }
      writes.push({ sql, params });
      const id = String(params[0]);
      if (sql.startsWith('DELETE FROM kv')) kv.delete(id);
      else if (sql.startsWith('DELETE FROM favorites WHERE')) fav.delete(id);
      else if (sql.startsWith('DELETE FROM favorites')) fav.clear();
      else if (sql.startsWith('INSERT OR IGNORE INTO favorites')) {
        if (!fav.has(id)) fav.set(id, { snapshot: String(params[1]), saved_at: String(params[2]) });
      } else if (sql.startsWith('INSERT INTO favorites')) {
        fav.set(id, { snapshot: String(params[1]), saved_at: String(params[2]) });
      } else throw new Error(`unexpected ${sql}`);
    },
  };
  const open = async () => {
    state.opens += 1;
    return db;
  };
  return { db, open, kv, fav, writes, state };
}

describe('createSqliteFavorites', () => {
  it('開啟時建立 favorites 表（含 WAL／busy_timeout）', async () => {
    const f = fakeDb();
    await createSqliteFavorites(f.open, { sleep: noSleep, log: quiet }).list();
    expect(f.state.execs).toEqual([FAVORITES_INIT_SQL]);
    expect(FAVORITES_INIT_SQL).toContain('PRAGMA journal_mode = WAL;');
    expect(FAVORITES_INIT_SQL).toContain('PRAGMA busy_timeout = 5000;');
    expect(FAVORITES_INIT_SQL).toContain('CREATE TABLE IF NOT EXISTS favorites');
  });

  it('一個場地一列：加入或移除只寫那一列，不會重寫其他收藏', async () => {
    const f = fakeDb();
    const s = createSqliteFavorites(f.open, { sleep: noSleep, log: quiet });
    await s.put(rec('a'));
    await s.put(rec('b'));
    await s.remove('a');
    expect(f.writes.map((w) => w.params[0])).toEqual(['a', 'b', 'a']);
    expect(f.writes.every((w) => w.params.length <= 3)).toBe(true);
    expect((await s.list()).map((r) => r.id)).toEqual(['b']);
  });

  it('讀取重試 3 次仍失敗 → 丟錯（不回傳空清單）', async () => {
    const f = fakeDb();
    f.fav.set('a', { snapshot: '{}', saved_at: '2026-11-01T00:00:00.000Z' });
    f.state.failReads = 99;
    const s = createSqliteFavorites(f.open, { sleep: noSleep, log: quiet });
    await expect(s.list()).rejects.toThrow('SQLITE_BUSY');
  });

  it('讀取失敗 2 次後成功 → 正常回傳（重試）', async () => {
    const f = fakeDb();
    f.fav.set('a', { snapshot: JSON.stringify({ name: 'A' }), saved_at: '2026-11-01T00:00:00.000Z' });
    f.state.failReads = 2;
    const s = createSqliteFavorites(f.open, { sleep: noSleep, log: quiet });
    expect((await s.list()).map((r) => r.name)).toEqual(['A']);
  });

  it('寫入重試 3 次仍失敗 → 丟錯（讓畫面顯示「收藏沒有存成功」）', async () => {
    const f = fakeDb();
    const s = createSqliteFavorites(f.open, { sleep: noSleep, log: quiet });
    await s.list();
    f.state.failWrites = 99;
    await expect(s.put(rec('a'))).rejects.toThrow('SQLITE_IOERR');
    await expect(s.remove('a')).rejects.toThrow('SQLITE_IOERR');
  });

  it('依加入時間新到舊；快照損毀的列只保留 id，不拖垮整份清單', async () => {
    const f = fakeDb();
    f.fav.set('old', { snapshot: JSON.stringify({ name: '舊' }), saved_at: '2026-01-01T00:00:00.000Z' });
    f.fav.set('bad', { snapshot: '{not json', saved_at: '2026-06-01T00:00:00.000Z' });
    f.fav.set('new', { snapshot: JSON.stringify({ name: '新' }), saved_at: '2026-11-01T00:00:00.000Z' });
    const items = await createSqliteFavorites(f.open, { sleep: noSleep, log: quiet }).list();
    expect(items.map((r) => r.id)).toEqual(['new', 'bad', 'old']);
    expect(items[1]).toMatchObject({ id: 'bad', name: '' });
  });

  it('舊版整包 JSON 搬成一列一筆，搬完才刪舊資料', async () => {
    const f = fakeDb();
    const legacy = [rec('x', '2026-11-02T00:00:00.000Z'), rec('y', '2026-11-03T00:00:00.000Z')];
    f.kv.set(LEGACY_FAVORITES_KEY, JSON.stringify({ state: { items: legacy }, version: 1 }));
    const s = createSqliteFavorites(f.open, { sleep: noSleep, log: quiet });
    expect((await s.list()).map((r) => r.id)).toEqual(['y', 'x']);
    expect(f.kv.has(LEGACY_FAVORITES_KEY)).toBe(false);
    const order = f.writes.map((w) => w.sql.split(' ').slice(0, 3).join(' '));
    expect(order).toEqual(['INSERT OR IGNORE', 'INSERT OR IGNORE', 'DELETE FROM kv']);
  });

  it('搬移中途寫入失敗：舊資料保留，下次重來且不重複', async () => {
    const f = fakeDb();
    f.kv.set(LEGACY_FAVORITES_KEY, JSON.stringify({ state: { items: [rec('x'), rec('y')] }, version: 1 }));
    // 第 2 筆寫入起連續失敗，超過重試次數
    let n = 0;
    const realRun = f.db.runAsync.bind(f.db);
    f.db.runAsync = async (sql, params) => {
      n += 1;
      if (n >= 2 && n <= 5) throw new Error('SQLITE_FULL');
      return realRun(sql, params);
    };
    const s = createSqliteFavorites(f.open, { sleep: noSleep, log: quiet });
    await expect(s.list()).rejects.toThrow('SQLITE_FULL');
    expect(f.kv.has(LEGACY_FAVORITES_KEY)).toBe(true);
    expect((await s.list()).map((r) => r.id).sort()).toEqual(['x', 'y']);
    expect(f.kv.has(LEGACY_FAVORITES_KEY)).toBe(false);
    expect(f.state.opens).toBeGreaterThanOrEqual(2); // 失敗後重新開啟
  });

  it('舊版 JSON 損毀：不刪舊資料、不擋住新收藏', async () => {
    const f = fakeDb();
    f.kv.set(LEGACY_FAVORITES_KEY, '{oops');
    const s = createSqliteFavorites(f.open, { sleep: noSleep, log: quiet });
    expect(await s.list()).toEqual([]);
    await s.put(rec('n'));
    expect(f.kv.get(LEGACY_FAVORITES_KEY)).toBe('{oops');
    expect((await s.list()).map((r) => r.id)).toEqual(['n']);
  });
});

describe('parseLegacyFavorites', () => {
  it('只接受 zustand persist 格式；欄位不完整的項目略過', () => {
    expect(parseLegacyFavorites(JSON.stringify({ state: { items: [rec('a'), { name: '沒有 id' }] } }))).toEqual([
      rec('a'),
    ]);
    expect(parseLegacyFavorites('[]')).toBeNull();
    expect(parseLegacyFavorites('nope')).toBeNull();
  });
});

describe('createWebFavorites', () => {
  function memoryStorage(): WebStorageLike & { data: Map<string, string> } {
    const data = new Map<string, string>();
    return {
      data,
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => void data.set(k, v),
      removeItem: (k) => void data.delete(k),
    };
  }

  it('寫入以「目前存著的內容」為基礎，只改一筆', async () => {
    const ls = memoryStorage();
    const a = createWebFavorites(() => ls);
    const b = createWebFavorites(() => ls); // 另一個實例（例如另一個分頁）
    await a.put(rec('a', '2026-11-01T00:00:00.000Z'));
    await b.put(rec('b', '2026-11-02T00:00:00.000Z'));
    await a.remove('zzz');
    expect((await a.list()).map((r) => r.id)).toEqual(['b', 'a']);
  });

  it('localStorage 不能用或內容損毀 → 丟錯（不當成沒有收藏、不覆蓋）', async () => {
    await expect(createWebFavorites(() => null).list()).rejects.toThrow();
    await expect(
      createWebFavorites(() => {
        throw new Error('SecurityError');
      }).put(rec('a')),
    ).rejects.toThrow('SecurityError');

    const ls = memoryStorage();
    ls.data.set(WEB_FAVORITES_KEY, '{broken');
    const s = createWebFavorites(() => ls);
    await expect(s.list()).rejects.toThrow();
    await expect(s.put(rec('a'))).rejects.toThrow();
    expect(ls.data.get(WEB_FAVORITES_KEY)).toBe('{broken');
  });

  it('容量已滿（setItem 丟錯）→ put 丟錯', async () => {
    const ls = memoryStorage();
    ls.setItem = () => {
      throw new Error('QuotaExceededError');
    };
    await expect(createWebFavorites(() => ls).put(rec('a'))).rejects.toThrow('QuotaExceededError');
  });

  it('舊版 v1 搬到 v2', async () => {
    const ls = memoryStorage();
    ls.data.set(LEGACY_FAVORITES_KEY, JSON.stringify({ state: { items: [rec('x')] }, version: 1 }));
    const s = createWebFavorites(() => ls);
    expect((await s.list()).map((r) => r.id)).toEqual(['x']);
    expect(ls.data.has(LEGACY_FAVORITES_KEY)).toBe(false);
    expect(JSON.parse(ls.data.get(WEB_FAVORITES_KEY) as string)).toHaveLength(1);
  });
});
