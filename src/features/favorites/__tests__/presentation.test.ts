/**
 * 收藏畫面的顯示規則（APP_SPEC §4.7；ADV-01／ADV-01c／ADV-05）。
 * 專案沒有元件測試工具（沒有 react-test-renderer／testing-library），所以把「畫面要顯示什麼」寫成純函式在這裡測，
 * 再用真的 store（注入假儲存）確認「store 發出的訊息 → 畫面會顯示的文字」整段串得起來；
 * 實際畫面由 e2e/favorites.spec.ts 在網頁版驗證（讀取失敗＋重試、寫入失敗訊息）。
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

import { FAVORITES_LIMIT, FAVORITES_MESSAGES } from '@/constants/favorites';
import { RECRUITMENT_STATUS } from '@/constants/kinds';
import {
  FAVORITES_FLASH_MS,
  FAVORITE_BOUNCE,
  favoriteButtonView,
  favoritePressFeedback,
  favoriteRowView,
  favoritesLoadMessage,
  favoritesScreenView,
  flashFor,
} from '@/features/favorites/presentation';
import type { FavoriteRecord, FavoritesStorage } from '@/services/storage/favoritesCore';
import * as storeModule from '@/store/favorites';
import type { VenueStatusInfo, VenueStatusLookup } from '@/types/domain';

const { createFavoritesStore } = storeModule;

const venue = (id: string) => ({ id, name: `場地 ${id}`, countyName: '臺中市', districtName: '北區', isDemo: false });

function fakeStorage(initial: FavoriteRecord[] = []) {
  const rows = new Map(initial.map((r) => [r.id, r]));
  const ctl = { failWrites: false, failList: false };
  const storage: FavoritesStorage = {
    async list() {
      if (ctl.failList) throw new Error('read failed');
      return [...rows.values()];
    },
    async put(item) {
      if (ctl.failWrites) throw new Error('write failed');
      rows.set(item.id, item);
    },
    async remove(id) {
      if (ctl.failWrites) throw new Error('write failed');
      rows.delete(id);
    },
    async clear() {
      if (ctl.failWrites) throw new Error('write failed');
      rows.clear();
    },
  };
  return { storage, ctl, rows };
}

beforeEach(() => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  jest.restoreAllMocks();
});

describe('favoriteRowView：收藏清單的一列寫什麼', () => {
  const ID = '7b1c4a10-0001-4000-8000-00000000000a';
  const TODAY = new Date('2026-12-30T10:00:00+08:00');
  const market = { ...venue(ID), name: '水源市場', countyName: '臺北市', districtName: '中正區' };
  const found = (info: Partial<VenueStatusInfo>): VenueStatusLookup => ({
    checked: new Set([ID]),
    statuses: new Map([[ID, { status: 'published', recruitmentStatus: null, recruitmentLastDay: null, description: null, ...info }]]),
    failed: 0,
  });
  const NOTE = '市場正在改建，攤商先搬到中繼市場。';

  it('招商中：寫哪天截止；明天、今天截止直接說', () => {
    const until = (day: string | null) =>
      favoriteRowView(market, found({ recruitmentStatus: 'open', recruitmentLastDay: day }), TODAY).recruitment;
    expect(until('2027-07-27')).toMatchObject({ status: 'open', deadline: '2027/07/27（二）截止' });
    expect(until('2026-12-31')).toMatchObject({ status: 'open', deadline: '明天截止' });
    expect(until('2026-12-30')).toMatchObject({ status: 'open', deadline: '今天截止' });
    expect(until(null)).toMatchObject({ status: 'open', deadline: null });
    // 打開收藏頁以後過了最後一天：不能還寫「招商中」
    expect(until('2026-12-29')).toMatchObject({ status: null, deadline: '12/29（二）已截止' });
  });

  it('VoiceOver 一次念完：名稱、哪一區、招商、哪天截止、說明；示意資料也說', () => {
    const open = found({ recruitmentStatus: 'open', recruitmentLastDay: '2026-12-31', description: NOTE });
    expect(favoriteRowView(market, open, TODAY)).toMatchObject({
      area: '臺北市中正區',
      badge: null,
      dimmed: false,
      note: '市場正在改建，攤商先搬到中繼市場',
      accessibilityLabel: '水源市場，臺北市中正區，招商中，明天截止，市場正在改建，攤商先搬到中繼市場',
    });
    expect(favoriteRowView({ ...market, isDemo: true }, found({}), TODAY).accessibilityLabel).toBe('水源市場，示意資料，臺北市中正區');
  });

  it.each(['always_open', 'not_announced', 'full', 'closed'] as const)('%s：和清單卡片掛同一個徽章，沒有截止日', (status) => {
    const view = favoriteRowView(market, found({ recruitmentStatus: status }), TODAY);
    expect(view.recruitment).toEqual({ status, deadline: null, spokenDeadline: null });
    expect(view.accessibilityLabel).toBe(`水源市場，臺北市中正區，${RECRUITMENT_STATUS[status].label}`);
  });

  it('暫停營業：不寫招商（會讓人以為現在能報名），照樣寫說明', () => {
    const paused = found({ status: 'temporarily_closed', recruitmentStatus: 'open', recruitmentLastDay: '2026-12-31', description: NOTE });
    expect(favoriteRowView(market, paused, TODAY)).toMatchObject({
      badge: 'temporarily_closed',
      dimmed: false,
      recruitment: null,
      note: '市場正在改建，攤商先搬到中繼市場',
      accessibilityLabel: '水源市場，暫停營業，臺北市中正區，市場正在改建，攤商先搬到中繼市場',
    });
  });

  it('已歇業、已下架：只剩徽章並變灰，不寫招商與說明', () => {
    const info = { recruitmentStatus: 'always_open', description: NOTE } as const;
    const closed = favoriteRowView(market, found({ status: 'permanently_closed', ...info }), TODAY);
    expect(closed).toMatchObject({ badge: 'permanently_closed', dimmed: true, recruitment: null, note: null });
    expect(closed.accessibilityLabel).toBe('水源市場，已歇業，臺北市中正區');
    // 草稿（管理員登入時讀得到）也是已下架：不能把草稿的說明寫出來
    const draft = favoriteRowView(market, found({ status: 'draft', ...info }), TODAY);
    expect(draft).toMatchObject({ badge: 'unlisted', dimmed: true, recruitment: null, note: null });
    const gone = favoriteRowView(market, { checked: new Set([ID]), statuses: new Map(), failed: 0 }, TODAY);
    expect(gone).toMatchObject({ badge: 'unlisted', dimmed: true, recruitment: null, note: null });
  });

  it('還沒查到、沒讀到：只寫收藏時存的名稱與地區', () => {
    for (const lookup of [undefined, { checked: new Set<string>(), statuses: new Map(), failed: 1 }]) {
      expect(favoriteRowView(market, lookup, TODAY)).toEqual({
        name: '水源市場',
        area: '臺北市中正區',
        isDemo: false,
        badge: null,
        dimmed: false,
        recruitment: null,
        note: null,
        lines: [],
        accessibilityLabel: '水源市場，臺北市中正區',
      });
    }
  });

  it('收藏時存的代碼是大寫：一樣對得上', () => {
    const view = favoriteRowView({ ...market, id: ID.toUpperCase() }, found({ recruitmentStatus: 'always_open' }), TODAY);
    expect(view.recruitment?.status).toBe('always_open');
  });
});

describe('favoriteButtonView：收藏按鈕', () => {
  it('讀取中：停用＋忙碌，名稱照樣說明按下去會做什麼', () => {
    expect(favoriteButtonView('loading', false)).toEqual({
      disabled: true,
      busy: true,
      accessibilityLabel: '加入收藏',
      text: '收藏',
      statusMessage: null,
    });
  });

  it('讀取失敗：停用（不忙碌），下方顯示讀取失敗說明（旁邊有重試）', () => {
    const v = favoriteButtonView('error', false);
    expect(v.disabled).toBe(true);
    expect(v.busy).toBe(false);
    expect(v.statusMessage).toBe(FAVORITES_MESSAGES.load_failed);
    expect(v.statusMessage).toBe('收藏暫時無法讀取，請稍後再試。');
  });

  it('可以操作：依是否已收藏切換名稱與文字，沒有說明', () => {
    expect(favoriteButtonView('ready', false)).toEqual({
      disabled: false,
      busy: false,
      accessibilityLabel: '加入收藏',
      text: '收藏',
      statusMessage: null,
    });
    expect(favoriteButtonView('ready', true)).toMatchObject({
      disabled: false,
      accessibilityLabel: '取消收藏',
      text: '已收藏',
    });
  });
});

describe('favoritePressFeedback：按了收藏鈕之後的回饋（DESIGN §7 第 4 項）', () => {
  it('加入收藏：彈跳＋success 觸覺', () => {
    expect(favoritePressFeedback(true, false)).toEqual({ bounce: true, haptic: 'success' });
  });

  it('加入收藏＋減少動態效果：不彈跳，觸覺照常（只換實心圖示＋觸覺）', () => {
    expect(favoritePressFeedback(true, true)).toEqual({ bounce: false, haptic: 'success' });
  });

  it('取消收藏（或沒加進去，例如已達上限）：減少動態效果開或關都不彈跳，輕觸覺', () => {
    expect(favoritePressFeedback(false, false)).toEqual({ bounce: false, haptic: 'light' });
    expect(favoritePressFeedback(false, true)).toEqual({ bounce: false, haptic: 'light' });
  });

  it('彈跳的數字照 DESIGN §7：放大到 1.25 倍、放大 120ms、彈回 damping 12／stiffness 220', () => {
    expect(FAVORITE_BOUNCE).toEqual({ peakScale: 1.25, upMs: 120, damping: 12, stiffness: 220 });
  });
});

describe('favoritesLoadMessage：行動列上方的讀取失敗說明', () => {
  it('只有讀取失敗才有，而且和收藏按鈕的說明是同一句', () => {
    expect(favoritesLoadMessage('error')).toBe('收藏暫時無法讀取，請稍後再試。');
    expect(favoritesLoadMessage('loading')).toBeNull();
    expect(favoritesLoadMessage('ready')).toBeNull();
    for (const status of ['loading', 'error', 'ready'] as const) {
      expect(favoritesLoadMessage(status)).toBe(favoriteButtonView(status, false).statusMessage);
    }
  });
});

describe('favoritesScreenView：收藏分頁', () => {
  it('讀取失敗一律顯示錯誤，絕不顯示「還沒有收藏」（ADV-01）', () => {
    expect(favoritesScreenView('error', 0)).toBe('error');
    expect(favoritesScreenView('error', 3)).toBe('error');
  });

  it('讀取中顯示載入中，不先閃一下空狀態', () => {
    expect(favoritesScreenView('loading', 0)).toBe('loading');
  });

  it('讀完：有收藏列清單，沒有才顯示空狀態', () => {
    expect(favoritesScreenView('ready', 0)).toBe('empty');
    expect(favoritesScreenView('ready', 1)).toBe('list');
  });
});

describe('flashFor：哪些訊息要短暫顯示', () => {
  it('寫入失敗用規格原文（APP_SPEC §4.7），已達上限也要顯示', () => {
    expect(flashFor({ kind: 'save_failed', message: FAVORITES_MESSAGES.save_failed, venueId: 'v-1' })).toEqual({
      kind: 'save_failed',
      message: '收藏沒有存成功，請再試一次',
    });
    expect(flashFor({ kind: 'limit_reached', message: FAVORITES_MESSAGES.limit_reached })).toEqual({
      kind: 'limit_reached',
      message: `收藏已達 ${FAVORITES_LIMIT} 筆上限，請先移除不需要的收藏。`,
    });
  });

  it('讀取中／讀取失敗由按鈕與分頁的固定狀態表示，不重複跳訊息', () => {
    expect(flashFor({ kind: 'load_failed', message: FAVORITES_MESSAGES.load_failed })).toBeNull();
    expect(flashFor({ kind: 'not_ready', message: FAVORITES_MESSAGES.not_ready })).toBeNull();
    expect(flashFor(null)).toBeNull();
  });

  it('訊息停留時間足夠閱讀（≥ 5 秒）', () => {
    expect(FAVORITES_FLASH_MS).toBeGreaterThanOrEqual(5000);
  });
});

describe('store → 畫面：整段串起來', () => {
  it('store 轉出的常數與 constants 是同一份（舊的 import 路徑照樣可用）', () => {
    expect(storeModule.FAVORITES_MESSAGES).toBe(FAVORITES_MESSAGES);
    expect(storeModule.FAVORITES_LIMIT).toBe(FAVORITES_LIMIT);
  });

  it('寫入失敗：按鈕還原成「加入收藏」，畫面顯示「收藏沒有存成功，請再試一次」；dismiss 後不再顯示', async () => {
    const f = fakeStorage();
    const store = createFavoritesStore(f.storage);
    await store.getState().hydrate();
    expect(favoriteButtonView(store.getState().status, false).disabled).toBe(false);

    f.ctl.failWrites = true;
    expect(store.getState().toggle(venue('v-1'))).toBe(true);
    await store.getState().flush();

    const isFav = store.getState().items.some((x) => x.id === 'v-1');
    expect(isFav).toBe(false);
    expect(favoriteButtonView(store.getState().status, isFav).accessibilityLabel).toBe('加入收藏');
    expect(flashFor(store.getState().notice)?.message).toBe('收藏沒有存成功，請再試一次');

    store.getState().dismissNotice();
    expect(flashFor(store.getState().notice)).toBeNull();
  });

  it('移除失敗（收藏分頁）：清單還原，同樣顯示寫入失敗訊息', async () => {
    const f = fakeStorage([{ ...venue('v-1'), addedAt: '2026-11-01T00:00:00.000Z' }]);
    const store = createFavoritesStore(f.storage);
    await store.getState().hydrate();
    f.ctl.failWrites = true;
    store.getState().remove('v-1');
    await store.getState().flush();
    expect(favoritesScreenView(store.getState().status, store.getState().items.length)).toBe('list');
    expect(flashFor(store.getState().notice)?.kind).toBe('save_failed');
  });

  it('已達上限：顯示上限訊息，按鈕不變成已收藏', async () => {
    const f = fakeStorage();
    const store = createFavoritesStore(f.storage, { limit: 1 });
    await store.getState().hydrate();
    store.getState().toggle(venue('a'));
    expect(store.getState().toggle(venue('b'))).toBe(false);
    expect(flashFor(store.getState().notice)?.kind).toBe('limit_reached');
  });

  it('讀取失敗：分頁顯示錯誤、按鈕停用；按「重試」（hydrate）成功後恢復', async () => {
    const f = fakeStorage([{ ...venue('old'), addedAt: '2026-11-01T00:00:00.000Z' }]);
    f.ctl.failList = true;
    const store = createFavoritesStore(f.storage);
    await store.getState().hydrate();
    const s1 = store.getState();
    expect(favoritesScreenView(s1.status, s1.items.length)).toBe('error');
    expect(favoriteButtonView(s1.status, false)).toMatchObject({ disabled: true, statusMessage: FAVORITES_MESSAGES.load_failed });
    // 讀取失敗的訊息由固定狀態表示，不另外跳出
    expect(flashFor(s1.notice)).toBeNull();

    f.ctl.failList = false;
    await store.getState().hydrate();
    const s2 = store.getState();
    expect(favoritesScreenView(s2.status, s2.items.length)).toBe('list');
    expect(favoriteButtonView(s2.status, true)).toMatchObject({ disabled: false, statusMessage: null });
  });
});
