/**
 * 地圖模式的標記規則（src/lib/bboxPins.ts，APP_SPEC §4.3）：畫面上最多 150 個標記；
 * 地圖範圍查詢失敗時保留上一次成功的標記並提示「無法更新地圖範圍」。
 * 跟 TanStack 實際的查詢結果一起跑的版本在 src/features/venues/__tests__/bboxQuery.test.ts。
 */
import { describe, expect, it } from '@jest/globals';

import {
  MAP_UPDATE_FAILED_TEXT,
  MAX_MARKERS,
  bboxPinsView,
  capMarkers,
  nextLastGoodPins,
  type BBoxPinsQuery,
} from '@/lib/bboxPins';

const ids = (n: number, prefix = 'v') => Array.from({ length: n }, (_, i) => `${prefix}-${i}`);

/** 查詢結果（預設：成功、不是佔位資料、沒有在查） */
function q(over: Partial<BBoxPinsQuery<string>> = {}): BBoxPinsQuery<string> {
  return { data: undefined, isSuccess: false, isPlaceholderData: false, isError: false, isFetching: false, ...over };
}

describe('capMarkers：畫面上最多 150 個標記', () => {
  it('上限是 150（規格 §4.3；react-native-maps 沒有群聚，太多會卡）', () => {
    expect(MAX_MARKERS).toBe(150);
  });

  it.each([0, 1, 149, 150])('%i 個：全部畫出來、沒有隱藏，回傳同一個陣列（不多做一份）', (n) => {
    const pins = ids(n);
    const r = capMarkers(pins);
    expect(r.shown).toBe(pins);
    expect(r.hidden).toBe(0);
  });

  it.each([
    [151, 1],
    [300, 150],
    [1000, 850],
  ])('%i 個：只畫前 150 個（照原本順序），其餘 %i 個算隱藏', (n, hidden) => {
    const pins = ids(n);
    const r = capMarkers(pins);
    expect(r.shown).toHaveLength(MAX_MARKERS);
    expect(r.shown).toEqual(pins.slice(0, MAX_MARKERS));
    expect(r.hidden).toBe(hidden);
    expect(pins).toHaveLength(n); // 不改原陣列
  });

  it('可以指定其他上限', () => {
    expect(capMarkers(ids(5), 3)).toEqual({ shown: ['v-0', 'v-1', 'v-2'], hidden: 2 });
  });
});

describe('nextLastGoodPins：上一次成功的標記', () => {
  const last = ids(2, 'old');
  const fresh = ids(3, 'new');

  it('這次真的成功（不是佔位資料）：換成這次的', () => {
    expect(nextLastGoodPins(q({ isSuccess: true, data: fresh }), last)).toBe(fresh);
    expect(nextLastGoodPins(q({ isSuccess: true, data: fresh }), undefined)).toBe(fresh);
  });

  it('成功但 0 筆（這個範圍真的沒有場地）：也要換，不能留著別的範圍的標記', () => {
    const empty: string[] = [];
    expect(nextLastGoodPins(q({ isSuccess: true, data: empty }), last)).toBe(empty);
  });

  it('載入中的佔位資料：不換（佔位資料不是這個範圍的結果；用跟手上不同的資料，才分得出換了沒）', () => {
    expect(nextLastGoodPins(q({ isSuccess: true, isPlaceholderData: true, data: fresh, isFetching: true }), last)).toBe(last);
    expect(
      nextLastGoodPins(q({ isSuccess: true, isPlaceholderData: true, data: fresh, isFetching: true }), undefined),
    ).toBeUndefined();
  });

  it('失敗、載入中、停用（沒有資料）：留著原本的', () => {
    expect(nextLastGoodPins(q({ isError: true }), last)).toBe(last);
    expect(nextLastGoodPins(q({ isFetching: true }), last)).toBe(last);
    expect(nextLastGoodPins(q(), last)).toBe(last);
    expect(nextLastGoodPins(q(), undefined)).toBeUndefined();
  });

  it('同一份資料再算一次：回傳同一個參考（hook 用 !== 判斷要不要更新，不會一直重繪）', () => {
    const r = q({ isSuccess: true, data: fresh });
    const once = nextLastGoodPins(r, undefined);
    expect(nextLastGoodPins(r, once)).toBe(once);
  });
});

describe('bboxPinsView：要畫的標記與失敗提示', () => {
  const last = ids(2, 'old');
  const fresh = ids(3, 'new');

  it('提示文字照規格', () => {
    expect(MAP_UPDATE_FAILED_TEXT).toBe('無法更新地圖範圍');
  });

  it('有資料（含載入中的佔位資料）：畫查詢手上的，不提示', () => {
    expect(bboxPinsView(q({ isSuccess: true, data: fresh }), last)).toEqual({ pins: fresh, updateFailed: false });
    expect(
      bboxPinsView(q({ isSuccess: true, isPlaceholderData: true, isFetching: true, data: last }), last),
    ).toEqual({ pins: last, updateFailed: false });
  });

  it('換了範圍又失敗（查詢沒有資料）：畫上一次成功的，並提示', () => {
    const r = bboxPinsView(q({ isError: true }), last);
    expect(r.pins).toBe(last);
    expect(r.updateFailed).toBe(true);
  });

  it('同一個範圍重新整理失敗（查詢還留著舊資料）：畫舊資料，也提示', () => {
    expect(bboxPinsView(q({ isError: true, data: fresh }), last)).toEqual({ pins: fresh, updateFailed: true });
  });

  it('按了重試、正在查：先收起提示，標記照舊；又失敗才再出現', () => {
    expect(bboxPinsView(q({ isError: true, isFetching: true }), last)).toEqual({ pins: last, updateFailed: false });
  });

  it('第一次就失敗（從來沒成功過）：沒有標記可留，只提示', () => {
    expect(bboxPinsView(q({ isError: true }), undefined)).toEqual({ pins: [], updateFailed: true });
  });

  it('什麼都沒有時的空陣列每次都是同一個（畫面的 useMemo 不會因此每次重算）', () => {
    expect(bboxPinsView(q(), undefined).pins).toBe(bboxPinsView(q({ isFetching: true }), undefined).pins);
  });
});
