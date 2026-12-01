/**
 * consumeFavoritesNotices：收藏訊息由「目前聚焦的畫面」取用（APP_SPEC §4.7）。
 * 用真的 store（createFavoritesStore＋假儲存）驗證：已在等的訊息、之後才來的訊息、不需短暫顯示的種類、
 * 停止取用後訊息留給下一個畫面、同一句話連續出現、兩個取用者不會重複顯示。
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

import { consumeFavoritesNotices } from '@/features/favorites/noticeConsumer';
import type { FavoritesFlash } from '@/features/favorites/presentation';
import type { FavoriteRecord, FavoritesStorage } from '@/services/storage/favoritesCore';
import { FAVORITES_MESSAGES, createFavoritesStore } from '@/store/favorites';

function venue(id: string) {
  return { id, name: `場地 ${id}`, countyName: '臺中市', districtName: '北區', isDemo: false };
}

/** 假儲存：failNext 次寫入會失敗（讓 store 發出「收藏沒有存成功」） */
function fakeStorage() {
  const rows = new Map<string, FavoriteRecord>();
  const ctl = { failNext: 0 };
  const write = async (fn: () => void) => {
    if (ctl.failNext > 0) {
      ctl.failNext -= 1;
      throw new Error('write failed');
    }
    fn();
  };
  const storage: FavoritesStorage = {
    async list() {
      return [...rows.values()];
    },
    put: (item) => write(() => rows.set(item.id, item)),
    remove: (id) => write(() => rows.delete(id)),
    clear: () => write(() => rows.clear()),
  };
  return { storage, ctl };
}

async function readyStore() {
  const f = fakeStorage();
  const store = createFavoritesStore(f.storage);
  await store.getState().hydrate();
  return { f, store };
}

/** 讓 store 發出一則 save_failed：加入一筆、寫入失敗、等佇列跑完 */
async function failOneSave(f: ReturnType<typeof fakeStorage>, store: ReturnType<typeof createFavoritesStore>, id: string) {
  f.ctl.failNext = 1;
  store.getState().toggle(venue(id));
  await store.getState().flush();
}

beforeEach(() => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  jest.restoreAllMocks();
});

describe('consumeFavoritesNotices', () => {
  it('開始取用前就在等的訊息：立刻取用一次並清掉（切回畫面時看得到在別頁發生的寫入失敗）', async () => {
    const { f, store } = await readyStore();
    await failOneSave(f, store, 'a');
    expect(store.getState().notice?.kind).toBe('save_failed');

    const flashes: FavoritesFlash[] = [];
    const stop = consumeFavoritesNotices(store, (x) => flashes.push(x));
    expect(flashes).toEqual([{ kind: 'save_failed', message: FAVORITES_MESSAGES.save_failed }]);
    expect(store.getState().notice).toBeNull();
    stop();
  });

  it('取用中才來的訊息：每則都顯示一次，取用後 store 的 notice 清掉', async () => {
    const { f, store } = await readyStore();
    const flashes: FavoritesFlash[] = [];
    const stop = consumeFavoritesNotices(store, (x) => flashes.push(x));
    expect(flashes).toEqual([]);

    await failOneSave(f, store, 'a');
    expect(flashes).toHaveLength(1);
    expect(flashes[0].message).toBe(FAVORITES_MESSAGES.save_failed);
    expect(store.getState().notice).toBeNull();
    stop();
  });

  it('同一句話連續出現兩次：顯示兩次（畫面靠 key 遞增重新計時）', async () => {
    const { f, store } = await readyStore();
    const flashes: FavoritesFlash[] = [];
    const stop = consumeFavoritesNotices(store, (x) => flashes.push(x));
    await failOneSave(f, store, 'a');
    await failOneSave(f, store, 'b');
    expect(flashes.map((x) => x.kind)).toEqual(['save_failed', 'save_failed']);
    stop();
  });

  it('不需要短暫顯示的種類（讀取中）：一樣取用並清掉，但不呼叫 onFlash（由按鈕的固定狀態表示）', () => {
    const store = createFavoritesStore(fakeStorage().storage);
    store.getState().toggle(venue('a'));
    expect(store.getState().notice?.kind).toBe('not_ready');

    const onFlash = jest.fn<(x: FavoritesFlash) => void>();
    const stop = consumeFavoritesNotices(store, onFlash);
    expect(onFlash).not.toHaveBeenCalled();
    expect(store.getState().notice).toBeNull();
    stop();
  });

  it('停止取用後（畫面失去焦點）的訊息留在 store，下一個開始取用的畫面才顯示', async () => {
    const { f, store } = await readyStore();
    const first = jest.fn<(x: FavoritesFlash) => void>();
    consumeFavoritesNotices(store, first)();

    await failOneSave(f, store, 'a');
    expect(first).not.toHaveBeenCalled();
    expect(store.getState().notice?.kind).toBe('save_failed');

    const second = jest.fn<(x: FavoritesFlash) => void>();
    const stop = consumeFavoritesNotices(store, second);
    expect(second).toHaveBeenCalledTimes(1);
    expect(store.getState().notice).toBeNull();
    stop();
  });

  it('兩個取用者同時訂閱：同一則訊息只會被顯示一次（先取用的清掉後，另一個看到的是 null）', async () => {
    const { f, store } = await readyStore();
    const a = jest.fn<(x: FavoritesFlash) => void>();
    const b = jest.fn<(x: FavoritesFlash) => void>();
    const stopA = consumeFavoritesNotices(store, a);
    const stopB = consumeFavoritesNotices(store, b);
    await failOneSave(f, store, 'a');
    expect(a.mock.calls.length + b.mock.calls.length).toBe(1);
    expect(store.getState().notice).toBeNull();
    stopA();
    stopB();
  });
});
