/**
 * 收藏 store 的細部規則（注入假儲存）：寫入順序、失敗還原不可蓋掉之後的操作、未就緒不寫入。
 * 端到端的「重開 App 後收藏還在」見 favorites.persistence.test.ts。
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

import type { FavoriteRecord, FavoritesStorage } from '@/services/storage/favoritesCore';
import { FAVORITES_MESSAGES, createFavoritesStore } from '@/store/favorites';

function venue(id: string) {
  return { id, name: `場地 ${id}`, countyName: '臺中市', districtName: '北區', isDemo: false };
}

/** 假儲存：可控制每個操作何時完成、成功或失敗 */
function fakeStorage(initial: FavoriteRecord[] = []) {
  const rows = new Map(initial.map((r) => [r.id, r]));
  const log: string[] = [];
  const ctl = { failNext: 0, failList: false };
  const storage: FavoritesStorage = {
    async list() {
      if (ctl.failList) throw new Error('read failed');
      return [...rows.values()].sort((a, b) => (a.addedAt < b.addedAt ? 1 : -1));
    },
    async put(item) {
      log.push(`put ${item.id}`);
      if (ctl.failNext > 0) {
        ctl.failNext -= 1;
        throw new Error('write failed');
      }
      rows.set(item.id, item);
    },
    async remove(id) {
      log.push(`remove ${id}`);
      if (ctl.failNext > 0) {
        ctl.failNext -= 1;
        throw new Error('write failed');
      }
      rows.delete(id);
    },
    async clear() {
      log.push('clear');
      if (ctl.failNext > 0) {
        ctl.failNext -= 1;
        throw new Error('write failed');
      }
      rows.clear();
    },
  };
  return { storage, rows, log, ctl };
}

const ids = (s: ReturnType<typeof createFavoritesStore>) => s.getState().items.map((f) => f.id);

beforeEach(() => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  jest.restoreAllMocks();
});

describe('未就緒時不寫入', () => {
  it('hydrate 前 toggle／remove／clear 都不動作，並回報「讀取中」；clear 回傳 false', async () => {
    const f = fakeStorage();
    const store = createFavoritesStore(f.storage);
    expect(store.getState().status).toBe('loading');
    expect(store.getState().toggle(venue('a'))).toBe(false);
    store.getState().remove('a');
    await expect(store.getState().clear()).resolves.toBe(false);
    expect(f.log).toEqual([]);
    expect(store.getState().notice?.message).toBe(FAVORITES_MESSAGES.not_ready);
  });

  it('讀取失敗 → status error；按收藏會在背景重讀，成功後可以操作', async () => {
    const f = fakeStorage([{ ...venue('old'), addedAt: '2026-11-01T00:00:00.000Z' }]);
    f.ctl.failList = true;
    const store = createFavoritesStore(f.storage);
    await store.getState().hydrate();
    expect(store.getState().status).toBe('error');
    expect(store.getState().notice?.message).toBe(FAVORITES_MESSAGES.load_failed);

    f.ctl.failList = false;
    store.getState().toggle(venue('a')); // 不寫入，但觸發重讀
    await store.getState().hydrate();
    expect(store.getState().status).toBe('ready');
    expect(store.getState().notice).toBeNull();
    expect(ids(store)).toEqual(['old']);
    expect(f.log).toEqual([]);
  });

  it('重複呼叫 hydrate 共用同一次讀取', async () => {
    const f = fakeStorage();
    const spy = jest.spyOn(f.storage, 'list');
    const store = createFavoritesStore(f.storage);
    await Promise.all([store.getState().hydrate(), store.getState().hydrate()]);
    await store.getState().hydrate();
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe('寫入順序與還原', () => {
  async function ready(initial: FavoriteRecord[] = []) {
    const f = fakeStorage(initial);
    let t = Date.UTC(2026, 10, 30, 0, 0, 0);
    const store = createFavoritesStore(f.storage, { now: () => new Date(t++) });
    await store.getState().hydrate();
    return { f, store };
  }

  it('快速加入又移除：資料庫依序執行，最後兩邊一致', async () => {
    const { f, store } = await ready();
    expect(store.getState().toggle(venue('a'))).toBe(true);
    expect(store.getState().toggle(venue('a'))).toBe(false);
    await store.getState().flush();
    expect(f.log).toEqual(['put a', 'remove a']);
    expect(f.rows.has('a')).toBe(false);
    expect(ids(store)).toEqual([]);
  });

  it('加入失敗但使用者已經又移除 → 還原不會把它加回來', async () => {
    const { f, store } = await ready();
    f.ctl.failNext = 1;
    store.getState().toggle(venue('a'));
    store.getState().toggle(venue('a'));
    await store.getState().flush();
    expect(ids(store)).toEqual([]);
    expect(f.rows.has('a')).toBe(false);
    expect(store.getState().notice?.kind).toBe('save_failed');
  });

  it('移除失敗但使用者已經又加回 → 還原不重複加入', async () => {
    const { f, store } = await ready([{ ...venue('a'), addedAt: '2026-11-01T00:00:00.000Z' }]);
    f.ctl.failNext = 1;
    store.getState().remove('a');
    store.getState().toggle(venue('a'));
    await store.getState().flush();
    expect(ids(store)).toEqual(['a']);
    expect(f.rows.has('a')).toBe(true);
  });

  it('移除失敗 → 依加入時間放回原位置', async () => {
    const { f, store } = await ready([
      { ...venue('c'), addedAt: '2026-11-03T00:00:00.000Z' },
      { ...venue('b'), addedAt: '2026-11-02T00:00:00.000Z' },
      { ...venue('a'), addedAt: '2026-11-01T00:00:00.000Z' },
    ]);
    f.ctl.failNext = 1;
    store.getState().remove('b');
    expect(ids(store)).toEqual(['c', 'a']);
    await store.getState().flush();
    expect(ids(store)).toEqual(['c', 'b', 'a']);
  });

  it('清空失敗 → 全部放回；成功 → 全部移除', async () => {
    const init = [
      { ...venue('b'), addedAt: '2026-11-02T00:00:00.000Z' },
      { ...venue('a'), addedAt: '2026-11-01T00:00:00.000Z' },
    ];
    const { f, store } = await ready(init);
    f.ctl.failNext = 1;
    await expect(store.getState().clear()).resolves.toBe(false);
    expect(ids(store)).toEqual(['b', 'a']);
    expect(store.getState().notice).toMatchObject({ kind: 'save_failed' });
    expect(store.getState().notice?.venueId).toBeUndefined();
    store.getState().dismissNotice();
    await expect(store.getState().clear()).resolves.toBe(true);
    expect(ids(store)).toEqual([]);
    expect(f.rows.size).toBe(0);
    expect(store.getState().notice).toBeNull();
  });

  it('clear 回傳時這次清除已經寫完；之後才排進來的寫入不必等（「我的 → 清除收藏」不會被卡住）', async () => {
    const { f, store } = await ready([{ ...venue('a'), addedAt: '2026-11-01T00:00:00.000Z' }]);
    // 下一次 put 卡住，直到測試放行
    let releasePut: () => void = () => undefined;
    const originalPut = f.storage.put.bind(f.storage);
    f.storage.put = (item) =>
      new Promise<void>((resolve, reject) => {
        releasePut = () => {
          originalPut(item).then(resolve, reject);
        };
      });

    const cleared = store.getState().clear();
    store.getState().toggle(venue('z'));
    await expect(cleared).resolves.toBe(true);
    expect(f.rows.has('a')).toBe(false);
    expect(ids(store)).toEqual(['z']);

    releasePut();
    await store.getState().flush();
    expect([...f.rows.keys()]).toEqual(['z']);
  });

  it('清除失敗時，清除之後才加入的收藏不會被還原蓋掉', async () => {
    const { f, store } = await ready([{ ...venue('a'), addedAt: '2026-11-01T00:00:00.000Z' }]);
    f.ctl.failNext = 1;
    const cleared = store.getState().clear();
    store.getState().toggle(venue('b'));
    await expect(cleared).resolves.toBe(false);
    await store.getState().flush();
    expect(ids(store)).toEqual(['b', 'a']);
  });

  it('同一毫秒連續加入：加入時間仍嚴格遞增（重開後順序正確）', async () => {
    const f = fakeStorage();
    const fixed = new Date('2026-11-30T00:00:00.000Z');
    const store = createFavoritesStore(f.storage, { now: () => fixed });
    await store.getState().hydrate();
    store.getState().toggle(venue('a'));
    store.getState().toggle(venue('b'));
    await store.getState().flush();
    const [b, a] = store.getState().items;
    expect(b.id).toBe('b');
    expect(b.addedAt > a.addedAt).toBe(true);
    expect((await f.storage.list()).map((r) => r.id)).toEqual(['b', 'a']);
  });

  it('dismissNotice 清掉訊息', async () => {
    const { f, store } = await ready();
    f.ctl.failNext = 1;
    store.getState().toggle(venue('a'));
    await store.getState().flush();
    expect(store.getState().notice).toMatchObject({ kind: 'save_failed', venueId: 'a' });
    store.getState().dismissNotice();
    expect(store.getState().notice).toBeNull();
  });

  it('上限可設定：滿了不加入、移除不受影響', async () => {
    const f = fakeStorage();
    const store = createFavoritesStore(f.storage, { limit: 2 });
    await store.getState().hydrate();
    expect(store.getState().toggle(venue('a'))).toBe(true);
    expect(store.getState().toggle(venue('b'))).toBe(true);
    expect(store.getState().toggle(venue('c'))).toBe(false);
    expect(store.getState().notice?.message).toBe(FAVORITES_MESSAGES.limit_reached);
    expect(store.getState().toggle(venue('a'))).toBe(false);
    expect(ids(store)).toEqual(['b']);
  });
});
