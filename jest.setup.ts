/**
 * Jest 共用設定（package.json jest.setupFiles）。
 *
 * expo-sqlite 是原生模組，jest 裡沒有實作：換成記憶體版的最小假資料庫，
 * 讓 import `src/services/storage/kv.ts` 的模組（queryClient、收藏 store）可以正常載入與測試
 * （收藏 store 一載入就會讀取，所以要有 getAllAsync，否則會在背景重試並印出警告）。
 * kv 的重試與 PRAGMA 行為另由 src/services/storage/__tests__/kv.test.ts 以注入的假資料庫測試。
 */
import { jest } from '@jest/globals';

jest.mock('expo-sqlite', () => {
  class MemoryDatabase {
    readonly rows = new Map<string, string>();
    readonly executed: string[] = [];
    async execAsync(source: string) {
      this.executed.push(source);
    }
    async getFirstAsync(_source: string, params: unknown[]) {
      const value = this.rows.get(String(params[0]));
      return value == null ? null : { value };
    }
    /** 收藏 store（模組載入時自動讀取）用：這個共用假資料庫沒有收藏，一律回空清單。
     *  收藏的讀寫行為另由 favorites.persistence.test.ts 以認得 favorites 表的假資料庫測試。 */
    async getAllAsync() {
      return [];
    }
    async runAsync(source: string, params: unknown[]) {
      if (source.startsWith('DELETE')) this.rows.delete(String(params[0]));
      else this.rows.set(String(params[0]), String(params[1]));
      return { changes: 1, lastInsertRowId: 0 };
    }
  }
  const databases = new Map<string, MemoryDatabase>();
  const open = (name: string) => {
    let db = databases.get(name);
    if (!db) {
      db = new MemoryDatabase();
      databases.set(name, db);
    }
    return db;
  };
  return {
    openDatabaseAsync: async (name: string) => open(name),
    openDatabaseSync: (name: string) => open(name),
  };
});
