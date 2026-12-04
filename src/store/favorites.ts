/**
 * 收藏（本機版，P1）：Zustand store ＋ 本機收藏儲存（ADR-0006；原生 SQLite、網頁 localStorage）。
 * 資料只存在這支手機；P1b 登入後再同步到 Supabase favorites 表。
 *
 * 對抗式審查 ADV-01／ADV-01c／ADV-05 之後的規則：
 * - 開機讀取（hydrate）完成前不准寫入：`status !== 'ready'` 時 toggle／remove／clear 不動作，只回報 notice。
 *   讀取失敗 → `status = 'error'`＋「收藏暫時無法讀取」，畫面可呼叫 `hydrate()` 重試；絕不當成「沒有收藏」。
 * - 每次寫入只動一個場地那一列（favoritesStorage.put／remove），依序執行，不會用記憶體裡的清單覆蓋整份資料。
 * - 寫入失敗（重試 3 次後）→ 還原畫面狀態＋notice「收藏沒有存成功，請再試一次」（APP_SPEC §4.7）。
 * - 上限 200 筆（APP_SPEC §4.7 建議值）：滿了 toggle 回 false＋notice。
 *
 * 不使用 zustand persist：它在 hydrate 完成前也會整包寫入，且讀取失敗時會以空清單覆蓋（ADV-01 的成因）。
 */
import { create } from 'zustand';

import { FAVORITES_LIMIT, FAVORITES_MESSAGES, type FavoritesNoticeKind } from '@/constants/favorites';
import type { FavoriteRecord, FavoritesStorage } from '@/services/storage/favoritesCore';
import { favoritesStorage } from '@/services/storage/kv';

export type FavoriteVenue = FavoriteRecord;

// 上限與訊息文字放在 src/constants/favorites.ts（畫面邏輯可以引用而不載入 store），這裡照舊轉出
export { FAVORITES_LIMIT, FAVORITES_MESSAGES };
export type { FavoritesNoticeKind };

export interface FavoritesNotice {
  kind: FavoritesNoticeKind;
  message: string;
  /** 與哪一個場地有關（寫入失敗時） */
  venueId?: string;
}

/** loading：開機讀取中；ready：可以讀寫；error：讀取失敗（可呼叫 hydrate() 重試） */
export type FavoritesStatus = 'loading' | 'ready' | 'error';

export interface FavoritesState {
  items: FavoriteVenue[];
  status: FavoritesStatus;
  /** 最近一則要告訴使用者的訊息（畫面顯示後呼叫 dismissNotice） */
  notice: FavoritesNotice | null;
  /** 從本機讀取收藏；讀取失敗時 status = 'error'。重複呼叫會共用同一次讀取 */
  hydrate: () => Promise<void>;
  /** 加入或移除；回傳操作後是否為收藏（未就緒、已達上限時不動作，回傳目前狀態） */
  toggle: (venue: Omit<FavoriteVenue, 'addedAt'>) => boolean;
  remove: (id: string) => void;
  /**
   * 全部清除（「我的 → 清除收藏」）；等這次寫入結束後回傳是否成功。
   * 未就緒或寫入失敗回傳 false，原因照舊放在 notice（呼叫的畫面自己顯示原因時要 dismissNotice）。
   */
  clear: () => Promise<boolean>;
  dismissNotice: () => void;
  /** 等待已排隊的寫入全部完成（測試、或需要確定已存檔時） */
  flush: () => Promise<void>;
}

export interface FavoritesStoreOptions {
  now?: () => Date;
  limit?: number;
  /** 建立時立即從本機讀取（App 用 true；測試可關掉自行呼叫 hydrate） */
  autoHydrate?: boolean;
}

const notice = (kind: FavoritesNoticeKind, venueId?: string): FavoritesNotice => ({
  kind,
  message: FAVORITES_MESSAGES[kind],
  ...(venueId ? { venueId } : {}),
});

/** 依 addedAt 新到舊插入（還原被移除的項目時用） */
function insertSorted(items: FavoriteVenue[], item: FavoriteVenue): FavoriteVenue[] {
  const i = items.findIndex((f) => f.addedAt < item.addedAt);
  return i < 0 ? [...items, item] : [...items.slice(0, i), item, ...items.slice(i)];
}

export function createFavoritesStore(storage: FavoritesStorage, opts: FavoritesStoreOptions = {}) {
  const now = opts.now ?? (() => new Date());
  const limit = opts.limit ?? FAVORITES_LIMIT;
  let hydrating: Promise<void> | null = null;
  /** 寫入依序執行：同一個場地快速加入又移除，資料庫的順序與畫面一致 */
  let writes: Promise<void> = Promise.resolve();
  let lastAddedMs = 0;

  const store = create<FavoritesState>()((set, get) => {
    const enqueue = (op: () => Promise<void>) => {
      writes = writes.then(op).catch(() => undefined);
    };

    /** 不同收藏的加入時間嚴格遞增（同一毫秒連按兩個，重開後順序仍正確） */
    const nextAddedAt = () => {
      lastAddedMs = Math.max(now().getTime(), lastAddedMs + 1);
      return new Date(lastAddedMs).toISOString();
    };

    /** 未就緒時不寫入（ADV-01）：回報原因；讀取失敗過就順便在背景再讀一次 */
    const ensureReady = (): boolean => {
      const { status } = get();
      if (status === 'ready') return true;
      set({ notice: notice(status === 'error' ? 'load_failed' : 'not_ready') });
      if (status === 'error') void get().hydrate();
      return false;
    };

    const add = (item: FavoriteVenue) => {
      set({ items: [item, ...get().items] });
      enqueue(async () => {
        try {
          await storage.put(item);
        } catch {
          // 還原：只撤掉「這一次」加入的那筆（之後若已被移除，就不必動）
          const items = get().items;
          const still = items.some((f) => f.id === item.id && f.addedAt === item.addedAt);
          set({
            items: still ? items.filter((f) => !(f.id === item.id && f.addedAt === item.addedAt)) : items,
            notice: notice('save_failed', item.id),
          });
        }
      });
    };

    const removeItem = (prev: FavoriteVenue) => {
      set({ items: get().items.filter((f) => f.id !== prev.id) });
      enqueue(async () => {
        try {
          await storage.remove(prev.id);
        } catch {
          // 還原：資料庫裡那一列還在；若使用者已經又加回來，就不重複加入
          const items = get().items;
          set({
            items: items.some((f) => f.id === prev.id) ? items : insertSorted(items, prev),
            notice: notice('save_failed', prev.id),
          });
        }
      });
    };

    return {
      items: [],
      status: 'loading',
      notice: null,

      hydrate: () => {
        if (get().status === 'ready') return Promise.resolve();
        if (hydrating) return hydrating;
        set({ status: 'loading' });
        hydrating = (async () => {
          try {
            const items = await storage.list();
            lastAddedMs = Math.max(lastAddedMs, ...items.map((f) => Date.parse(f.addedAt) || 0));
            const n = get().notice;
            set({ items, status: 'ready', notice: n?.kind === 'load_failed' || n?.kind === 'not_ready' ? null : n });
          } catch (e) {
            console.warn('[favorites] 讀取失敗：', e instanceof Error ? e.message : e);
            set({ status: 'error', notice: notice('load_failed') });
          } finally {
            hydrating = null;
          }
        })();
        return hydrating;
      },

      toggle: (venue) => {
        const existing = get().items.find((f) => f.id === venue.id);
        if (!ensureReady()) return Boolean(existing);
        if (existing) {
          removeItem(existing);
          return false;
        }
        if (get().items.length >= limit) {
          set({ notice: notice('limit_reached') });
          return false;
        }
        add({ ...venue, addedAt: nextAddedAt() });
        return true;
      },

      remove: (id) => {
        if (!ensureReady()) return;
        const existing = get().items.find((f) => f.id === id);
        if (existing) removeItem(existing);
      },

      clear: () => {
        if (!ensureReady()) return Promise.resolve(false);
        const previous = get().items;
        set({ items: [] });
        let ok = false;
        enqueue(async () => {
          try {
            await storage.clear();
            ok = true;
          } catch {
            // 還原沒被清掉的：資料庫是一次 DELETE，失敗就是全部都還在
            const current = get().items;
            const merged = previous.reduce(
              (acc, f) => (acc.some((x) => x.id === f.id) ? acc : insertSorted(acc, f)),
              current,
            );
            set({ items: merged, notice: notice('save_failed') });
          }
        });
        // 等的是「排到這次清除為止」的佇列（不會 reject）：之後才排進來的寫入不必等，也不會卡住畫面
        const done = writes;
        return done.then(() => ok);
      },

      dismissNotice: () => set({ notice: null }),

      flush: async () => {
        // 排隊中途可能又加入新的寫入：直到佇列不再變動為止
        let current: Promise<void>;
        do {
          current = writes;
          await current;
        } while (current !== writes);
      },
    };
  });

  if (opts.autoHydrate) void store.getState().hydrate();
  return store;
}

export const useFavoritesStore = createFavoritesStore(favoritesStorage, { autoHydrate: true });

export function useIsFavorite(id: string | undefined): boolean {
  return useFavoritesStore((s) => (id ? s.items.some((f) => f.id === id) : false));
}

/** 收藏是否可以操作（開機讀取完成）；畫面可據此停用收藏按鈕或顯示重試 */
export function useFavoritesStatus(): FavoritesStatus {
  return useFavoritesStore((s) => s.status);
}
