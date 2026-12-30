import { describe, expect, it } from '@jest/globals';

import { SEARCH_VENUE_LIMIT } from '@/lib/searchQuery';
import type { SearchResult } from '@/types/domain';

import {
  COLLAPSED_GROUPS,
  SEARCH_GROUPS,
  SEARCH_GROUP_PREVIEW,
  VENUE_LIMIT_HINT,
  previewGroup,
  searchRowView,
} from '../resultGroups';

const rows = (n: number) => Array.from({ length: n }, (_, i) => `r${i + 1}`);

describe('previewGroup（APP_SPEC §4.6：每組先顯示 5 筆＋「顯示全部」）', () => {
  it('預設先顯示 5 筆', () => {
    expect(SEARCH_GROUP_PREVIEW).toBe(5);
  });

  it('0～5 筆：全部顯示、沒有按鈕', () => {
    for (const n of [0, 1, 4, 5]) {
      expect(previewGroup(rows(n), 'venue', false)).toEqual({ shown: rows(n), showAllLabel: null, moreHint: null });
    }
  });

  it('多 1 筆也收：6 筆 → 前 5 筆＋「顯示全部 6 個…」', () => {
    expect(previewGroup(rows(6), 'venue', false)).toEqual({ shown: rows(5), showAllLabel: '顯示全部 6 個場地', moreHint: null });
  });

  it('按鈕寫出總數與種類（三組各自的量詞）', () => {
    expect(previewGroup(rows(29), 'district', false).showAllLabel).toBe('顯示全部 29 個鄉鎮市區');
    expect(previewGroup(rows(9), 'county', false).showAllLabel).toBe('顯示全部 9 個縣市');
    expect(previewGroup(rows(20), 'venue', false).showAllLabel).toBe('顯示全部 20 個場地');
    expect(previewGroup(rows(SEARCH_VENUE_LIMIT - 1), 'venue', false).showAllLabel).toBe('顯示全部 49 個場地');
  });

  it('場地拿滿資料庫上限 50 筆：不知道總數，不寫「全部」，說明可能還有、怎麼縮小範圍（展開後說明還在）', () => {
    expect(SEARCH_VENUE_LIMIT).toBe(50);
    expect(previewGroup(rows(50), 'venue', false)).toEqual({
      shown: rows(5),
      showAllLabel: '顯示前 50 個場地',
      moreHint: VENUE_LIMIT_HINT,
    });
    expect(previewGroup(rows(50), 'venue', true)).toEqual({ shown: rows(50), showAllLabel: null, moreHint: VENUE_LIMIT_HINT });
    expect(VENUE_LIMIT_HINT).toMatch(/最符合的 50 個場地.*可能還有更多.*縣市或區名/);
  });

  it('縣市與鄉鎮市區是手機裡的資料、數得到總數：再多筆也寫「全部」、沒有說明', () => {
    expect(previewGroup(rows(170), 'district', false)).toEqual({
      shown: rows(5),
      showAllLabel: '顯示全部 170 個鄉鎮市區',
      moreHint: null,
    });
    expect(previewGroup(rows(170), 'district', true).moreHint).toBeNull();
  });

  it('展開後全部顯示、沒有按鈕，順序不變', () => {
    expect(previewGroup(rows(29), 'district', true)).toEqual({ shown: rows(29), showAllLabel: null, moreHint: null });
  });

  it('可以指定先顯示幾筆；不合理的數字（0、負數、NaN、Infinity）用預設 5', () => {
    expect(previewGroup(rows(10), 'venue', false, 3).shown).toEqual(rows(3));
    expect(previewGroup(rows(10), 'venue', false, 2.9).shown).toEqual(rows(2));
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(previewGroup(rows(10), 'venue', false, bad).shown).toEqual(rows(5));
    }
  });

  it('不改輸入的陣列、回傳的也不是同一個陣列', () => {
    const input = rows(3);
    const out = previewGroup(input, 'county', false);
    expect(out.shown).not.toBe(input);
    out.shown.push('x');
    expect(input).toEqual(rows(3));
  });

  it('組標題與收合初始狀態', () => {
    expect(Object.values(SEARCH_GROUPS).map((g) => g.title)).toEqual(['縣市', '鄉鎮市區', '場地']);
    expect(COLLAPSED_GROUPS).toEqual({ county: false, district: false, venue: false });
  });
});

describe('searchRowView：場地那一列寫什麼（和收藏清單同一套）', () => {
  const TODAY = new Date('2026-12-30T10:00:00+08:00');
  const market: SearchResult = {
    kind: 'venue',
    id: 'v1',
    title: '中山市場',
    subtitle: '苗栗縣頭份市',
    lng: null,
    lat: null,
    rank: 0,
    isDemo: false,
    status: 'published',
    recruitmentStatus: 'open',
    recruitmentLastDay: '2026-12-31',
    description: '這裡是中繼市場。',
  };

  it('營業中：招商與截止日、說明都寫；VoiceOver 念「名稱，哪一區，招商，截止日，說明」', () => {
    expect(searchRowView(market, TODAY)).toMatchObject({
      name: '中山市場',
      area: '苗栗縣頭份市',
      badge: null,
      dimmed: false,
      recruitment: { status: 'open', deadline: '明天截止' },
      note: '這裡是中繼市場',
      accessibilityLabel: '中山市場，苗栗縣頭份市，招商中，明天截止，這裡是中繼市場',
    });
  });

  it('暫停營業、已歇業：念完名稱就念狀態，再念在哪裡；示意資料也要說；都不寫招商', () => {
    const label = (r: Partial<SearchResult>) => searchRowView({ ...market, ...r }, TODAY).accessibilityLabel;
    expect(label({ status: 'temporarily_closed' })).toBe('中山市場，暫停營業，苗栗縣頭份市，這裡是中繼市場');
    expect(label({ status: 'permanently_closed', subtitle: '苗栗縣頭份市・又稱「中山公有市場」' })).toBe(
      '中山市場，已歇業，苗栗縣頭份市・又稱「中山公有市場」',
    );
    expect(label({ status: 'permanently_closed', isDemo: true })).toBe('中山市場，已歇業，示意資料，苗栗縣頭份市');
    expect(label({ status: 'temporarily_closed', subtitle: null, description: null })).toBe('中山市場，暫停營業');
    for (const status of ['temporarily_closed', 'permanently_closed'] as const) {
      const view = searchRowView({ ...market, status }, TODAY);
      expect([view.badge, view.recruitment, view.dimmed]).toEqual([status, null, status === 'permanently_closed']);
    }
  });

  it('App 不認得的營業狀態：不當成營業中，不寫招商', () => {
    const view = searchRowView({ ...market, status: undefined }, TODAY);
    expect(view).toMatchObject({ badge: null, recruitment: null, note: null, accessibilityLabel: '中山市場，苗栗縣頭份市' });
  });
});
