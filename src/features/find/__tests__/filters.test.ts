import { describe, expect, it } from '@jest/globals';

import {
  DEFAULT_FIND_FILTERS,
  activeFilterCount,
  dayLabel,
  feeLabel,
  findScopeLabel,
  isFilterActive,
  toFindFilters,
  type FindUiFilters,
} from '@/features/find/filters';
import { applyFilter, useFindStore } from '@/store/find';

/** 2026-11-30（週一）中午，台灣時間 */
const NOW = new Date('2026-11-30T04:00:00Z');
const f = (over: Partial<FindUiFilters>): FindUiFilters => ({ ...DEFAULT_FIND_FILTERS, ...over });

describe('toFindFilters', () => {
  it('預設：不限條件、全台（不再固定試點臺中市，ADR-0019）、排除未查證', () => {
    expect(toFindFilters(DEFAULT_FIND_FILTERS, { coords: null, now: NOW })).toEqual({
      near: null,
      radiusKm: null,
      weekday: null,
      sessionTypes: null,
      maxDailyFee: null,
      goods: null,
      recruitingOnly: false,
      countyCode: null,
      includeUnknownLegal: false,
    });
  });

  it('「今天」依台灣時間換算（00:00 切換）', () => {
    expect(toFindFilters(f({ day: 'today' }), { coords: null, now: NOW }).weekday).toBe(1);
    expect(toFindFilters(f({ day: 'today' }), { coords: null, now: new Date('2026-11-29T15:59:00Z') }).weekday).toBe(7);
    // 剛好跨過台灣 00:00（UTC 16:00）的前後 1 毫秒：週日 23:59:59.999 → 週日，週一 00:00:00.000 → 週一
    // （用 UTC 或手機時區的星期幾算的話，這兩個時間會是同一天）
    expect(toFindFilters(f({ day: 'today' }), { coords: null, now: new Date('2026-11-29T15:59:59.999Z') }).weekday).toBe(7);
    expect(toFindFilters(f({ day: 'today' }), { coords: null, now: new Date('2026-11-29T16:00:00.000Z') }).weekday).toBe(1);
    // 台灣週一 07:59（UTC 還是週日 23:59）：照台灣算是週一
    expect(toFindFilters(f({ day: 'today' }), { coords: null, now: new Date('2026-11-29T23:59:00Z') }).weekday).toBe(1);
    expect(toFindFilters(f({ day: 6 }), { coords: null, now: NOW }).weekday).toBe(6);
  });

  it('距離只在有座標時生效', () => {
    expect(toFindFilters(f({ radiusKm: 30 }), { coords: null, now: NOW })).toMatchObject({ radiusKm: null, countyCode: null });
    expect(toFindFilters(f({ radiusKm: 30 }), { coords: { lng: 120.7, lat: 24.1 }, now: NOW })).toMatchObject({
      near: { lng: 120.7, lat: 24.1 },
      radiusKm: 30,
      countyCode: null,
    });
  });

  it('縣市直接帶入；和距離同時設定時兩個都送（都要符合），不會互相蓋掉', () => {
    expect(toFindFilters(f({ countyCode: '63000' }), { coords: null, now: NOW })).toMatchObject({
      radiusKm: null,
      countyCode: '63000',
    });
    expect(
      toFindFilters(f({ countyCode: '63000', radiusKm: 5 }), { coords: { lng: 121.5, lat: 25.0 }, now: NOW }),
    ).toMatchObject({ radiusKm: 5, countyCode: '63000' });
  });

  it('時段「其他」展開為假日市集、廟會、日間市場、其他', () => {
    expect(toFindFilters(f({ sessionTiles: ['night_market', 'other'] }), { coords: null, now: NOW }).sessionTypes).toEqual([
      'night_market',
      'weekend_fair',
      'temple_fair',
      'daytime_market',
      'other',
    ]);
  });

  it('攤費上限、類別、招商、含未查證直接帶入', () => {
    expect(
      toFindFilters(f({ maxDailyFee: 1000, goods: ['food'], recruitingOnly: true, includeUnknownLegal: true }), {
        coords: null,
        now: NOW,
      }),
    ).toMatchObject({ maxDailyFee: 1000, goods: ['food'], recruitingOnly: true, includeUnknownLegal: true });
  });
});

describe('findScopeLabel（狀態文字開頭的範圍）', () => {
  it('沒選縣市也沒有距離＝全台；縣市在前、距離在後', () => {
    expect(findScopeLabel({ countyCode: null, radiusKm: null }, null)).toBe('全台');
    expect(findScopeLabel({ countyCode: '63000', radiusKm: null }, '臺北市')).toBe('臺北市');
    expect(findScopeLabel({ countyCode: null, radiusKm: 15 }, null)).toBe('15 公里內');
    expect(findScopeLabel({ countyCode: '63000', radiusKm: 5 }, '臺北市')).toBe('臺北市・5 公里內');
  });
  it('代碼查不到名稱（不該發生）時不顯示代碼', () => {
    expect(findScopeLabel({ countyCode: '99999', radiusKm: null }, null)).toBe('指定縣市');
  });
});

describe('標籤', () => {
  it('dayLabel／feeLabel', () => {
    expect(dayLabel('today', NOW)).toBe('今天（週一）');
    expect(dayLabel(6, NOW)).toBe('週六');
    expect(feeLabel(1000)).toBe('≤ NT$1,000／日');
  });

  it('isFilterActive／activeFilterCount', () => {
    expect(activeFilterCount(DEFAULT_FIND_FILTERS)).toBe(0);
    const g = f({ day: 6, goods: ['food'], recruitingOnly: true });
    expect(isFilterActive(g, 'day')).toBe(true);
    expect(isFilterActive(g, 'radiusKm')).toBe(false);
    expect(activeFilterCount(g)).toBe(3);
  });
});

describe('篩選狀態（放寬條件＝清除最近設定的一個）', () => {
  it('applyFilter 依設定順序記錄；清除時移出', () => {
    let s = { filters: DEFAULT_FIND_FILTERS, order: [] as (keyof FindUiFilters)[] };
    s = applyFilter(s, 'day', 6);
    s = applyFilter(s, 'maxDailyFee', 1000);
    s = applyFilter(s, 'day', 7); // 重新設定 → 移到最後
    expect(s.order).toEqual(['maxDailyFee', 'day']);
    s = applyFilter(s, 'maxDailyFee', null);
    expect(s.order).toEqual(['day']);
  });

  it('縣市也是一個條件：算進「清除」的數量；最後設定的是縣市時「放寬條件」清掉縣市、其他保留', () => {
    const st = useFindStore.getState();
    st.clearAll();
    st.setFilter('day', 6);
    st.setFilter('countyCode', '63000');
    expect(activeFilterCount(useFindStore.getState().filters)).toBe(2);
    useFindStore.getState().relax();
    expect(useFindStore.getState().filters).toMatchObject({ countyCode: null, day: 6 });
    useFindStore.getState().clearAll();
    expect(useFindStore.getState().filters).toEqual(DEFAULT_FIND_FILTERS);
  });

  it('relax 清除最後設定的條件；clearAll 全部清除', () => {
    const st = useFindStore.getState();
    st.clearAll();
    st.setFilter('day', 6);
    st.setFilter('maxDailyFee', 1000);
    useFindStore.getState().relax();
    expect(useFindStore.getState().filters).toMatchObject({ day: 6, maxDailyFee: null });
    useFindStore.getState().relax();
    expect(useFindStore.getState().filters.day).toBeNull();
    useFindStore.getState().relax(); // 沒有條件時不變
    expect(useFindStore.getState().order).toEqual([]);
    useFindStore.getState().setFilter('goods', ['food']);
    useFindStore.getState().clearAll();
    expect(useFindStore.getState().filters).toEqual(DEFAULT_FIND_FILTERS);
  });
});
