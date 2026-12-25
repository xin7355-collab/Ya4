import { describe, expect, it } from '@jest/globals';

import { collapsedDistrictsLabel, countyDistrictList, emptyDistrictText } from '@/lib/countyDistricts';

const D = [
  { code: '66000030', name: '南區' },
  { code: '66000010', name: '中區' },
  { code: '66000020', name: '東區' },
  { code: '66000040', name: '西區' },
  { code: '66000050', name: '北區' },
];

describe('countyDistrictList（APP_SPEC §4.2：只列有資料的區，0 筆的收合）', () => {
  it('有資料的依場地數多到少、同數依代碼；0 筆的依代碼收合', () => {
    const r = countyDistrictList(D, { '66000020': 2, '66000050': 3, '66000010': 2 });
    expect(r.listed.map((d) => [d.name, d.count])).toEqual([
      ['北區', 3],
      ['中區', 2],
      ['東區', 2],
    ]);
    expect(r.collapsed.map((d) => [d.name, d.count])).toEqual([
      ['南區', 0],
      ['西區', 0],
    ]);
  });

  it('每一區都在而且只出現一次（列出＋收合＝全部）', () => {
    const r = countyDistrictList(D, { '66000030': 1 });
    const all = [...r.listed, ...r.collapsed].map((d) => d.code).sort();
    expect(all).toEqual(D.map((d) => d.code).sort());
  });

  it('件數未知（null）：全部列出、依代碼、不收合、件數 null（不能把每一區都說成沒有資料）', () => {
    const r = countyDistrictList(D, null);
    expect(r.listed.map((d) => d.code)).toEqual(['66000010', '66000020', '66000030', '66000040', '66000050']);
    expect(r.listed.every((d) => d.count === null)).toBe(true);
    expect(r.collapsed).toEqual([]);
  });

  it('一區都沒有資料：全部收合；空的 counts、0、負數、NaN 都當 0', () => {
    const r = countyDistrictList(D, { '66000010': 0, '66000020': -1, '66000030': Number.NaN });
    expect(r.listed).toEqual([]);
    expect(r.collapsed).toHaveLength(5);
    expect(countyDistrictList(D, {}).collapsed).toHaveLength(5);
  });

  it('不改動傳入的陣列', () => {
    const copy = D.map((d) => ({ ...d }));
    countyDistrictList(D, { '66000050': 1 });
    expect(D).toEqual(copy);
  });
});

describe('收合列與 0 筆區的文字', () => {
  it('沒篩選：「其他 N 區尚無資料」；一區都沒有：「N 區都尚無資料」', () => {
    expect(collapsedDistrictsLabel(16, { tileLabel: null, anyListed: true })).toBe('其他 16 區尚無資料');
    expect(collapsedDistrictsLabel(29, { tileLabel: null, anyListed: false })).toBe('29 區都尚無資料');
  });

  it('有篩選：說「沒有某分類的資料」——不說「尚無資料」（那一區可能有別的場地），也不說「沒有夜市」（可能只是還不知道營業時間）', () => {
    expect(collapsedDistrictsLabel(26, { tileLabel: '夜市', anyListed: true })).toBe('其他 26 區沒有「夜市」的資料');
    expect(collapsedDistrictsLabel(29, { tileLabel: '夜市', anyListed: false })).toBe('29 區都沒有「夜市」的資料');
    expect(emptyDistrictText(null)).toBe('尚無收錄場地');
    expect(emptyDistrictText('早市')).toBe('沒有「早市」的資料');
  });
});
