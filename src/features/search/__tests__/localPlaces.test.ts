import { describe, expect, it } from '@jest/globals';

import { getAllDistricts } from '@/features/map/adminAreas';
import { searchLocalPlaces } from '@/features/search/localPlaces';

describe('本機縣市/鄉鎮市區搜尋', () => {
  it('「台中」找得到「臺中市」（台/臺互通，驗收標準）', () => {
    const r = searchLocalPlaces('台中');
    expect(r.counties[0]).toMatchObject({ kind: 'county', id: '66000', title: '臺中市' });
  });

  it('「臺北」與「台北」結果相同', () => {
    expect(searchLocalPlaces('臺北').counties.map((c) => c.id)).toEqual(searchLocalPlaces('台北').counties.map((c) => c.id));
  });

  it('鄉鎮市區：「北屯」→ 臺中市北屯區；可用縣市＋區名', () => {
    expect(searchLocalPlaces('北屯').districts[0]).toMatchObject({ id: '66000080', title: '北屯區', subtitle: '臺中市' });
    expect(searchLocalPlaces('台中霧峰').districts[0]).toMatchObject({ id: '66000260' });
  });

  it('離島：蘭嶼鄉屬臺東縣、馬祖＝連江縣', () => {
    expect(searchLocalPlaces('蘭嶼').districts[0]).toMatchObject({ subtitle: '臺東縣' });
    expect(searchLocalPlaces('馬祖').counties[0]).toMatchObject({ id: '09007', title: '連江縣' });
  });

  it('空字串沒有結果', () => {
    expect(searchLocalPlaces('  ')).toEqual({ counties: [], districts: [] });
  });

  it('「台中」「臺中市」「台 中」「台　中」（全形空白）都找到臺中市且排第一（APP_SPEC §4.6）', () => {
    for (const q of ['台中', '臺中', '台中市', '臺中市', '台 中', '台\u3000中', '\u3000台中\u3000']) {
      expect(searchLocalPlaces(q).counties[0]).toMatchObject({ id: '66000', title: '臺中市' });
    }
  });

  it('「東區」每筆都標所屬縣市（同名的區分得出來）', () => {
    const rows = searchLocalPlaces('東區', Number.POSITIVE_INFINITY).districts;
    expect(rows.length).toBeGreaterThan(1);
    for (const r of rows) expect(r).toMatchObject({ title: '東區', subtitle: expect.stringMatching(/[縣市]$/) });
    expect(new Set(rows.map((r) => r.subtitle)).size).toBe(rows.length);
  });

  it('limit 給 Infinity 回傳全部（搜尋頁「顯示全部 N 個」的 N 要是真的總數）', () => {
    // 區名含「區」的全部列出；縣市名與英文名都不含「區」，所以總數＝區名含「區」的個數
    const expected = getAllDistricts().filter((d) => d.name.includes('區')).length;
    expect(expected).toBeGreaterThan(80); // 以前搜尋頁截到 80 筆
    expect(searchLocalPlaces('區', Number.POSITIVE_INFINITY).districts).toHaveLength(expected);
  });
});
