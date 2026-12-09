import { describe, expect, it } from '@jest/globals';

import { countyPageState } from '@/lib/countyPage';

const ROW = { districtCode: '63000010' };

describe('countyPageState（縣市頁畫哪一種版面）', () => {
  it('各區件數回來了就以它為準：有列＝data，空陣列＝empty（不管首頁快取怎麼說）', () => {
    expect(countyPageState({ districtRows: [ROW], districtPending: false, countyTotal: 0 })).toBe('data');
    expect(countyPageState({ districtRows: [], districtPending: false, countyTotal: 12 })).toBe('empty');
    expect(countyPageState({ districtRows: [ROW], districtPending: false, countyTotal: undefined })).toBe('data');
    expect(countyPageState({ districtRows: [], districtPending: false, countyTotal: undefined })).toBe('empty');
  });

  it('各區件數還沒回來、首頁說有資料：先畫有資料的版面（件數區塊自己顯示骨架）', () => {
    expect(countyPageState({ districtRows: undefined, districtPending: true, countyTotal: 12 })).toBe('data');
  });

  it('各區件數還沒回來、首頁說 0：先等（快取可能是舊的），不先畫「建置中」再跳成有資料', () => {
    expect(countyPageState({ districtRows: undefined, districtPending: true, countyTotal: 0 })).toBe('loading');
  });

  it('各區件數查失敗：首頁有數字就用它（先看資料，再看錯誤）', () => {
    expect(countyPageState({ districtRows: undefined, districtPending: false, countyTotal: 0 })).toBe('empty');
    expect(countyPageState({ districtRows: undefined, districtPending: false, countyTotal: 5 })).toBe('data');
  });

  it('兩個都沒有：查詢中＝loading；失敗＝unknown（不能說成「建置中」）', () => {
    expect(countyPageState({ districtRows: undefined, districtPending: true, countyTotal: undefined })).toBe('loading');
    expect(countyPageState({ districtRows: undefined, districtPending: false, countyTotal: undefined })).toBe('unknown');
  });
});
