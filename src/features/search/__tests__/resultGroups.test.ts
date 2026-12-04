import { describe, expect, it } from '@jest/globals';

import { COLLAPSED_GROUPS, SEARCH_GROUPS, SEARCH_GROUP_PREVIEW, previewGroup } from '../resultGroups';

const rows = (n: number) => Array.from({ length: n }, (_, i) => `r${i + 1}`);

describe('previewGroup（APP_SPEC §4.6：每組先顯示 5 筆＋「顯示全部」）', () => {
  it('預設先顯示 5 筆', () => {
    expect(SEARCH_GROUP_PREVIEW).toBe(5);
  });

  it('0～5 筆：全部顯示、沒有按鈕', () => {
    for (const n of [0, 1, 4, 5]) {
      expect(previewGroup(rows(n), 'venue', false)).toEqual({ shown: rows(n), showAllLabel: null });
    }
  });

  it('多 1 筆也收：6 筆 → 前 5 筆＋「顯示全部 6 個…」', () => {
    expect(previewGroup(rows(6), 'venue', false)).toEqual({ shown: rows(5), showAllLabel: '顯示全部 6 個場地' });
  });

  it('按鈕寫出總數與種類（三組各自的量詞）', () => {
    expect(previewGroup(rows(29), 'district', false).showAllLabel).toBe('顯示全部 29 個鄉鎮市區');
    expect(previewGroup(rows(9), 'county', false).showAllLabel).toBe('顯示全部 9 個縣市');
    expect(previewGroup(rows(20), 'venue', false).showAllLabel).toBe('顯示全部 20 個場地');
  });

  it('展開後全部顯示、沒有按鈕，順序不變', () => {
    expect(previewGroup(rows(29), 'district', true)).toEqual({ shown: rows(29), showAllLabel: null });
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
