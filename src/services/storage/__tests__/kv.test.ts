import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { backoffDelay, withRetry } from '@/lib/retry';
import { KV_DATABASE_NAME, kvStorage } from '@/services/storage/kv';
import {
  DEMO_KV_DATABASE_NAME,
  KV_INIT_SQL,
  LIVE_KV_DATABASE_NAME,
  LIVE_WEB_KEY_PREFIX,
  createSqliteKv,
  createWebStorageKv,
  kvDatabaseName,
  withKeyPrefix,
  type KvDatabase,
} from '@/services/storage/kvCore';
import { kvStorage as webKv } from '@/services/storage/kv.web';
import { isSupabaseConfigured } from '@/services/supabase/config';

/** 記憶體假資料庫：可指定前 N 次呼叫失敗 */
function fakeDb(failFirst = 0) {
  const rows = new Map<string, string>();
  const executed: string[] = [];
  let calls = 0;
  const maybeFail = () => {
    calls += 1;
    if (calls <= failFirst) throw new Error('database is locked');
  };
  const db: KvDatabase = {
    async execAsync(sql) {
      executed.push(sql);
    },
    async getFirstAsync<T>(_sql: string, params: (string | number | null)[]) {
      maybeFail();
      const v = rows.get(String(params[0]));
      return (v == null ? null : { value: v }) as T | null;
    },
    async runAsync(sql, params) {
      maybeFail();
      if (sql.startsWith('DELETE')) rows.delete(String(params[0]));
      else rows.set(String(params[0]), String(params[1]));
    },
  };
  return { db, rows, executed, calls: () => calls };
}

const noSleep = async () => undefined;

describe('withRetry（指數退避）', () => {
  it('等待時間 100 → 200 → 400ms', () => {
    expect([0, 1, 2].map((i) => backoffDelay(i))).toEqual([100, 200, 400]);
  });

  it('失敗 3 次後第 4 次成功', async () => {
    const waits: number[] = [];
    let n = 0;
    const result = await withRetry(
      async () => {
        n += 1;
        if (n < 4) throw new Error('busy');
        return 'ok';
      },
      { sleep: async (ms) => void waits.push(ms) },
    );
    expect(result).toBe('ok');
    expect(n).toBe(4);
    expect(waits).toEqual([100, 200, 400]);
  });

  it('超過 3 次重試仍失敗 → 丟出最後的錯誤', async () => {
    let n = 0;
    await expect(
      withRetry(
        async () => {
          n += 1;
          throw new Error(`第 ${n} 次`);
        },
        { sleep: noSleep },
      ),
    ).rejects.toThrow('第 4 次');
    expect(n).toBe(4);
  });

  it('shouldRetry 回傳 false 時不重試', async () => {
    let n = 0;
    await expect(
      withRetry(
        async () => {
          n += 1;
          throw new Error('格式錯誤');
        },
        { sleep: noSleep, shouldRetry: () => false },
      ),
    ).rejects.toThrow();
    expect(n).toBe(1);
  });
});

describe('createSqliteKv', () => {
  it('開啟時先執行 WAL、busy_timeout 並建立 kv 表', async () => {
    const f = fakeDb();
    const kv = createSqliteKv(async () => f.db, { sleep: noSleep });
    await kv.getItem('x');
    expect(f.executed).toEqual([KV_INIT_SQL]);
    expect(KV_INIT_SQL).toContain('PRAGMA journal_mode = WAL;');
    expect(KV_INIT_SQL).toContain('PRAGMA busy_timeout = 5000;');
    expect(KV_INIT_SQL).toContain('CREATE TABLE IF NOT EXISTS kv');
  });

  it('只開啟一次資料庫', async () => {
    const f = fakeDb();
    let opens = 0;
    const kv = createSqliteKv(
      async () => {
        opens += 1;
        return f.db;
      },
      { sleep: noSleep },
    );
    await Promise.all([kv.setItem('a', '1'), kv.setItem('b', '2'), kv.getItem('a')]);
    expect(opens).toBe(1);
  });

  it('寫入、讀取、刪除', async () => {
    const f = fakeDb();
    const kv = createSqliteKv(async () => f.db, { sleep: noSleep });
    await kv.setItem('fav', '[1]');
    expect(await kv.getItem('fav')).toBe('[1]');
    await kv.setItem('fav', '[1,2]');
    expect(await kv.getItem('fav')).toBe('[1,2]');
    await kv.removeItem('fav');
    expect(await kv.getItem('fav')).toBeNull();
  });

  it('資料庫被鎖住時重試（前 2 次失敗仍寫入成功）', async () => {
    const f = fakeDb(2);
    const kv = createSqliteKv(async () => f.db, { sleep: noSleep, onGiveUp: () => undefined });
    await kv.setItem('k', 'v');
    expect(f.rows.get('k')).toBe('v');
    expect(f.calls()).toBe(3);
  });

  it('重試用盡 → 放棄寫入並記錄，不丟錯（App 照常運作）', async () => {
    const f = fakeDb(100);
    const gaveUp: string[] = [];
    const kv = createSqliteKv(async () => f.db, {
      sleep: noSleep,
      onGiveUp: (op, key) => void gaveUp.push(`${op}:${key}`),
    });
    await expect(kv.setItem('k', 'v')).resolves.toBeUndefined();
    await expect(kv.getItem('k')).resolves.toBeNull();
    expect(gaveUp).toEqual(['set:k', 'get:k']);
    expect(f.calls()).toBe(8); // 每個操作 1 + 3 次重試
  });

  it('開啟失敗時下一次會重新開啟', async () => {
    const f = fakeDb();
    let opens = 0;
    const kv = createSqliteKv(
      async () => {
        opens += 1;
        if (opens === 1) throw new Error('無法開啟');
        return f.db;
      },
      { sleep: noSleep },
    );
    await kv.setItem('k', 'v');
    expect(opens).toBe(2);
    expect(await kv.getItem('k')).toBe('v');
  });
});

describe('createWebStorageKv（localStorage）', () => {
  it('一般讀寫', async () => {
    const m = new Map<string, string>();
    const kv = createWebStorageKv(() => ({
      getItem: (k) => m.get(k) ?? null,
      setItem: (k, v) => void m.set(k, v),
      removeItem: (k) => void m.delete(k),
    }));
    await kv.setItem('a', '1');
    expect(await kv.getItem('a')).toBe('1');
    await kv.removeItem('a');
    expect(await kv.getItem('a')).toBeNull();
  });

  it('localStorage 丟錯（私密瀏覽、容量滿）時不中斷', async () => {
    const kv = createWebStorageKv(() => ({
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {
        throw new Error('SecurityError');
      },
    }));
    await expect(kv.setItem('a', '1')).resolves.toBeUndefined();
    await expect(kv.getItem('a')).resolves.toBeNull();
    await expect(kv.removeItem('a')).resolves.toBeUndefined();
  });

  it('沒有 localStorage 時回傳 null', async () => {
    const kv = createWebStorageKv(() => null);
    expect(await kv.getItem('a')).toBeNull();
    const throwing = createWebStorageKv(() => {
      throw new Error('blocked');
    });
    expect(await throwing.getItem('a')).toBeNull();
  });
});

describe('網頁版兩份共用一個 localStorage：正式資料的 key 前面加字（ADR-0022）', () => {
  /** 示意版（/Ya4/）與正式版（/Ya4/app/）是同一個網站，瀏覽器給同一個 localStorage */
  function shared() {
    const m = new Map<string, string>();
    const storage = {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
    };
    return { m, demo: withKeyPrefix(() => storage, ''), live: withKeyPrefix(() => storage, LIVE_WEB_KEY_PREFIX) };
  }

  it('同一個 key 各存各的；示意版維持原本的 key（改了等於把現在存的丟掉）', async () => {
    const { m, demo, live } = shared();
    const [demoKv, liveKv] = [createWebStorageKv(demo), createWebStorageKv(live)];
    await demoKv.setItem('favorites', '示意');
    expect(await liveKv.getItem('favorites')).toBeNull();
    await liveKv.setItem('favorites', '正式');
    expect(await demoKv.getItem('favorites')).toBe('示意');
    expect([...m.keys()].sort()).toEqual(['favorites', `${LIVE_WEB_KEY_PREFIX}favorites`]);
    await liveKv.removeItem('favorites');
    expect(await liveKv.getItem('favorites')).toBeNull();
    expect(await demoKv.getItem('favorites')).toBe('示意');
  });

  it('沒有 localStorage、瀏覽器不給用：和沒加字的時候一樣（讀不到、不中斷）', async () => {
    expect(withKeyPrefix(() => null, LIVE_WEB_KEY_PREFIX)()).toBeNull();
    const blocked = createWebStorageKv(
      withKeyPrefix(() => {
        throw new Error('SecurityError');
      }, LIVE_WEB_KEY_PREFIX),
    );
    await expect(blocked.setItem('a', '1')).resolves.toBeUndefined();
    expect(await blocked.getItem('a')).toBeNull();
  });

  it('kv.web.ts 照資料模式選：示意資料不加字，其他都加', () => {
    const src = readFileSync(join(__dirname, '..', 'kv.web.ts'), 'utf8');
    expect(src).toContain("withKeyPrefix(getLocalStorage, dataMode === 'mock' ? '' : LIVE_WEB_KEY_PREFIX)");
    // 快取與收藏都要走加過字的那一個
    expect(src).toContain('createWebStorageKv(getStorage)');
    expect(src).toContain('createWebFavorites(getStorage)');
  });
});

describe('平台實作（jest 以記憶體版 expo-sqlite 代替）', () => {
  it('原生 kv（expo-sqlite mock）可讀寫', async () => {
    await kvStorage.setItem('native-key', 'v1');
    expect(await kvStorage.getItem('native-key')).toBe('v1');
  });

  it('網頁 kv 在沒有 localStorage 的環境回傳 null、不丟錯', async () => {
    await expect(webKv.setItem('k', 'v')).resolves.toBeUndefined();
    const v = await webKv.getItem('k');
    expect(v === null || v === 'v').toBe(true);
  });
});

describe('原生資料庫檔名：正式資料與示意資料分開（kvDatabaseName）', () => {
  it('正式資料維持原本的檔名（改名＝使用者手機裡的收藏不見）', () => {
    expect(LIVE_KV_DATABASE_NAME).toBe('vendorlife-kv.db');
    expect(kvDatabaseName(true)).toBe('vendorlife-kv.db');
  });

  it('示意資料用另一個檔：iPhone 上的示意資料版不會把收藏與快取混進正式版', () => {
    expect(kvDatabaseName(false)).toBe(DEMO_KV_DATABASE_NAME);
    expect(DEMO_KV_DATABASE_NAME).not.toBe(LIVE_KV_DATABASE_NAME);
    expect(DEMO_KV_DATABASE_NAME).toMatch(/^[a-z0-9-]+\.db$/);
  });

  it('原生 kv 依目前的資料模式選檔名；快取與收藏開同一個檔，不在 kv.ts 寫死檔名', () => {
    expect(KV_DATABASE_NAME).toBe(kvDatabaseName(isSupabaseConfigured));
    const src = readFileSync(join(__dirname, '..', 'kv.ts'), 'utf8');
    expect(src.match(/openDatabaseAsync\(KV_DATABASE_NAME\)/g)).toHaveLength(2);
    expect(src).not.toMatch(/openDatabaseAsync\(\s*['"`]/);
    expect(src).not.toMatch(/['"`][^'"`\n]*\.db['"`]/);
    // 資料模式要從沒有任何 import 的 config.ts 拿：從 client.ts 拿，日後形成循環 import 時會讀到 undefined，
    // 正式版就悄悄改開示意資料的檔（收藏全部不見）
    expect(src).toContain("from '@/services/supabase/config'");
    expect(src).not.toContain("from '@/services/supabase/client'");
  });

  it('config.ts 不 import 任何東西（不可能形成循環），client.ts 用的是同一份設定', () => {
    const config = readFileSync(join(__dirname, '..', '..', 'supabase', 'config.ts'), 'utf8');
    expect(config).not.toMatch(/^\s*import\b/m);
    expect(config).not.toMatch(/\brequire\(/);
    const client = readFileSync(join(__dirname, '..', '..', 'supabase', 'client.ts'), 'utf8');
    expect(client).toContain("from './config'");
    expect(client).not.toMatch(/process\.env\.EXPO_PUBLIC_/);
  });
});
