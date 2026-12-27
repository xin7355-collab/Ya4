import { describe, expect, it } from '@jest/globals';

import {
  DEFAULT_FIND_FILTERS,
  RECRUITING_UI_FILTERS,
  activeFilterCount,
  dayLabel,
  feeLabel,
  findCoverageNotes,
  findNotes,
  findScopeLabel,
  findSortLabel,
  isFilterActive,
  toFindFilters,
  type FindUiFilters,
} from '@/features/find/filters';
import { normalizeFindFilters } from '@/lib/findVenues';
import { applyFilter, useFindStore } from '@/store/find';

/** 2026-11-30（週一）中午，台灣時間 */
const NOW = new Date('2026-11-30T04:00:00Z');
const f = (over: Partial<FindUiFilters>): FindUiFilters => ({ ...DEFAULT_FIND_FILTERS, ...over });

describe('toFindFilters', () => {
  it('預設：不限條件、全台（不再固定試點臺中市，ADR-0019）、合法性未查證的也列出（ADR-0021 補充八）', () => {
    expect(toFindFilters(DEFAULT_FIND_FILTERS, { coords: null, now: NOW })).toEqual({
      near: null,
      radiusKm: null,
      weekday: null,
      sessionTypes: null,
      maxDailyFee: null,
      goods: null,
      recruitingOnly: false,
      countyCode: null,
      includeUnknownLegal: true,
    });
  });

  it('「只看合法性已查證」打開才排除未查證的；每次都明確送出（find_venues 沒收到時會當作不列）', () => {
    expect(toFindFilters(f({ verifiedLegalOnly: true }), { coords: null, now: NOW }).includeUnknownLegal).toBe(false);
    expect(toFindFilters(f({ verifiedLegalOnly: false }), { coords: null, now: NOW }).includeUnknownLegal).toBe(true);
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

  it('攤費上限、類別、招商直接帶入；和「只看合法性已查證」可以同時設定', () => {
    expect(
      toFindFilters(f({ maxDailyFee: 1000, goods: ['food'], recruitingOnly: true, verifiedLegalOnly: true }), {
        coords: null,
        now: NOW,
      }),
    ).toMatchObject({ maxDailyFee: 1000, goods: ['food'], recruitingOnly: true, includeUnknownLegal: false });
  });
});

describe('findNotes（結果下方的固定小字）', () => {
  it('平常說未查證的也會列出、擺攤前先確認、怎麼只看查到依據的', () => {
    const notes = findNotes(DEFAULT_FIND_FILTERS);
    expect(notes).toHaveLength(3);
    expect(notes[2]).toContain('合法性未查證的場地也會列出');
    expect(notes[2]).toContain('擺攤前請先向主管機關確認');
    expect(notes[2]).toContain('「只看合法性已查證」');
  });
  it('打開「只看合法性已查證」之後不能再說「也會列出」；前兩句不變', () => {
    const notes = findNotes(f({ verifiedLegalOnly: true }));
    expect(notes[2]).toBe('目前只列出合法性已查證的場地。');
    expect(notes.slice(0, 2)).toEqual(findNotes(DEFAULT_FIND_FILTERS).slice(0, 2));
  });
});

describe('findCoverageNotes（設了條件時，清單上方說沒有那種資料的場地不會出現）', () => {
  const taichung = { name: '臺中市', coverage: { total: 119, session: 103, day: 54, fee: 0, goods: 0 } };
  const SESSION = '臺中市有 16 個場地還不知道是哪一類市場，不會出現。';
  const DAY = '臺中市有 65 個場地還沒有營業日資料，不會出現。';
  const FEE = '臺中市 119 個場地都還沒有攤位費資料，所以沒有結果。';

  it('沒設條件、或只設和資料有無無關的條件（縣市、招商中、合法性）：不寫', () => {
    expect(findCoverageNotes(DEFAULT_FIND_FILTERS, taichung)).toEqual([]);
    expect(findCoverageNotes(f({ countyCode: '66000', recruitingOnly: true, verifiedLegalOnly: true, radiusKm: 5 }), taichung)).toEqual([]);
  });

  it('星期（含「今天」）看營業日、時段看是哪一類市場；一起設只寫營業日那一句（不知道哪一類的也不知道營業日）', () => {
    expect(findCoverageNotes(f({ day: 6 }), taichung)).toEqual([DAY]);
    expect(findCoverageNotes(f({ day: 'today' }), taichung)).toEqual([DAY]);
    expect(findCoverageNotes(f({ sessionTiles: ['night_market'] }), taichung)).toEqual([SESSION]);
    expect(findCoverageNotes(f({ day: 7, sessionTiles: ['other'] }), taichung)).toEqual([DAY]);
  });

  it('攤位費上限、可擺類別各一行；順序固定：營業日、攤位費、可擺類別', () => {
    expect(findCoverageNotes(f({ maxDailyFee: 500 }), taichung)).toEqual([FEE]);
    expect(findCoverageNotes(f({ goods: ['drink'], maxDailyFee: 500, day: 6 }), taichung)).toEqual([
      DAY,
      FEE,
      '臺中市 119 個場地都還沒有可擺類別資料，所以沒有結果。',
    ]);
  });

  it('不知道件數（有距離條件、還沒取得）：只說一般的那一句；每個場地都有資料：不寫', () => {
    expect(findCoverageNotes(f({ day: 6, maxDailyFee: 500 }), { name: '臺中市', coverage: null })).toEqual([
      '還沒有營業日資料的場地不會出現。',
      '還沒有攤位費資料的場地不會出現。',
    ]);
    expect(findCoverageNotes(f({ day: 6 }), { name: '某縣', coverage: { total: 12, session: 12, day: 12, fee: 0, goods: 0 } })).toEqual([]);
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

describe('findSortLabel（狀態文字的排序說明；順序由 find_venues 決定）', () => {
  const near = { lng: 120.68, lat: 24.14 };
  it('有座標照距離；沒有座標時是能報名、有攤位費的在前，只看招商中時說快截止的在前', () => {
    expect(findSortLabel({ near: null, recruitingOnly: false })).toBe('能報名、有攤位費的優先');
    expect(findSortLabel({ near: null, recruitingOnly: true })).toBe('快截止的排前面');
    expect(findSortLabel({ near, recruitingOnly: false })).toBe('依距離排序');
    // 有定位時不管有沒有只看招商中，資料庫都照距離排，不能寫成「快截止的排前面」
    expect(findSortLabel({ near, recruitingOnly: true })).toBe('依距離排序');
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
    // 「只看合法性已查證」：打開才算一個條件（「清除」才會出現），平常都列不算
    expect(isFilterActive(g, 'verifiedLegalOnly')).toBe(false);
    expect(activeFilterCount(f({ verifiedLegalOnly: true }))).toBe(1);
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

  it('「只看合法性已查證」：「放寬條件」「清除」都會回到未查證的也列出', () => {
    const st = useFindStore.getState();
    st.clearAll();
    st.setFilter('day', 6);
    st.setFilter('verifiedLegalOnly', true);
    expect(useFindStore.getState().order).toEqual(['day', 'verifiedLegalOnly']);
    useFindStore.getState().relax();
    expect(useFindStore.getState().filters).toMatchObject({ day: 6, verifiedLegalOnly: false });
    useFindStore.getState().setFilter('verifiedLegalOnly', true);
    useFindStore.getState().clearAll();
    expect(useFindStore.getState().filters).toEqual(DEFAULT_FIND_FILTERS);
  });

  it('首頁「招商中 N 處」按進去：只留只看招商中、用清單列；之前選過的縣市、星期、地圖模式都清掉，和首頁是同一份清單', () => {
    const st = useFindStore.getState();
    st.clearAll();
    st.setFilter('countyCode', '09007');
    st.setFilter('day', 'today');
    st.setFilter('verifiedLegalOnly', true);
    st.setViewMode('map');
    useFindStore.getState().showRecruiting();
    const { filters, order, viewMode } = useFindStore.getState();
    expect(filters).toEqual(f({ recruitingOnly: true }));
    expect(viewMode).toBe('list');
    // 「放寬條件」「清除」照常拿得掉
    expect(order).toEqual(['recruitingOnly']);
    expect(activeFilterCount(filters)).toBe(1);
    // 查詢條件一樣才會共用快取：按進去不用再等一次
    const context = { coords: null, now: NOW };
    expect(normalizeFindFilters(toFindFilters(filters, context))).toEqual(
      normalizeFindFilters(toFindFilters(RECRUITING_UI_FILTERS, context)),
    );
    useFindStore.getState().relax();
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
