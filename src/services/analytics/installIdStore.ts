/**
 * 匿名安裝 ID 的本機儲存（ADR-0008 §4）：本機 kv（原生 SQLite、網頁 localStorage）的
 * `vendorlife.analytics.install.v1`，內容 `{ id, createdDate }`。
 *
 * - 第一次 resolve() 讀本機，之後用記憶體裡的那份（只有這裡會寫這個 key）：網頁版 localStorage 不能用
 *   （私密瀏覽、被清除）時 kv 讀寫會靜靜失敗，ID 就只存在記憶體，這次開啟內一直是同一個，下次開啟換新
 *   （ADR 已知限制：網頁版不重複數偏高，報表分平台看）。
 * - 每次 App 回到前景都呼叫 resolve()：到期（滿 90 天後的第一個台灣週一）就換新 ID。
 * - resolve／reset 依序執行，不會兩個同時產生不同的 ID。
 * - ID 不含任何個資，不與帳號、廣告 ID、推播 token 連結。
 */
import {
  parseInstallIdRecord,
  resolveInstallId,
  serializeInstallIdRecord,
  type InstallIdRecord,
  type InstallIdResolution,
} from '@/lib/analyticsInstallId';
import type { KeyValueStore } from '@/services/storage/kvCore';

export const INSTALL_ID_STORAGE_KEY = 'vendorlife.analytics.install.v1';

export interface InstallIdStore {
  /** 這次開啟要用的 ID（必要時建立或輪替並寫回本機） */
  resolve(): Promise<InstallIdResolution>;
  /** 「重設統計 ID」：立刻換新 ID */
  reset(): Promise<InstallIdRecord>;
}

export function createInstallIdStore(
  kv: KeyValueStore,
  deps: { newId: () => string; today: () => string },
): InstallIdStore {
  let cached: InstallIdRecord | null = null;
  let loaded = false;
  let chain: Promise<unknown> = Promise.resolve();

  /** 依序執行（前一個失敗也不影響下一個） */
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = chain.then(fn, fn);
    chain = next.catch(() => undefined);
    return next;
  };

  const persist = (r: InstallIdRecord) => kv.setItem(INSTALL_ID_STORAGE_KEY, serializeInstallIdRecord(r));

  return {
    resolve: () =>
      serial(async () => {
        if (!loaded) {
          cached = parseInstallIdRecord(await kv.getItem(INSTALL_ID_STORAGE_KEY));
          loaded = true;
        }
        const r = resolveInstallId(cached, deps.today(), deps.newId);
        if (r.changed) {
          cached = r.record;
          await persist(r.record);
        }
        return r;
      }),
    reset: () =>
      serial(async () => {
        const rec: InstallIdRecord = { id: deps.newId(), createdDate: deps.today() };
        cached = rec;
        loaded = true;
        await persist(rec);
        return rec;
      }),
  };
}
