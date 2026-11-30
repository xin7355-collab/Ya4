import { describe, expect, it } from '@jest/globals';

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
});
