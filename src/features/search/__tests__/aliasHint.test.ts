import { describe, expect, it } from '@jest/globals';

import type { SearchResult } from '@/types/domain';

import { withAliasHints } from '../aliasHint';

/** 場地搜尋結果的副標（縣市與區名用真的資料）；挑哪一個別名的規則在 src/lib/__tests__/venueSearch.test.ts */
function row(partial: Partial<SearchResult>): SearchResult {
  return { kind: 'venue', id: 'v', title: '甲', subtitle: '臺北市松山區', lng: null, lat: null, rank: 0, isDemo: false, ...partial };
}

describe('withAliasHints', () => {
  const wuchang = row({ id: 'w', title: '南京東路5段59巷27弄攤販集中場', aliases: ['武昌市場'] });

  it('打別名找到的：副標後面加「又稱「…」」，其他欄位不動', () => {
    expect(withAliasHints([wuchang], '武昌市場')).toEqual([{ ...wuchang, subtitle: '臺北市松山區・又稱「武昌市場」' }]);
    // 前面加縣市、區名也一樣
    for (const q of ['台北武昌市場', '臺北市松山區武昌市場', '松山武昌市場']) {
      expect(withAliasHints([wuchang], q)[0]?.subtitle).toBe('臺北市松山區・又稱「武昌市場」');
    }
  });

  it('只多了縣市或區名的別名不寫（副標已經有）；同一個場地別的別名看得出來時還是寫', () => {
    const huangshi = row({ id: 'h', title: '黃石市場', subtitle: '新北市板橋區', aliases: ['板橋黃石市場'] });
    expect(withAliasHints([huangshi], '板橋市場')).toEqual([huangshi]);
    const east = row({ id: 'e', title: '東門公有零售市場', subtitle: '新竹市東區', aliases: ['新竹市東門公有零售市場', '東門城市場'] });
    expect(withAliasHints([east], '新竹市市場')).toEqual([east]);
    expect(withAliasHints([east], '東門城')[0]?.subtitle).toBe('新竹市東區・又稱「東門城市場」');
  });

  it('沒有副標時不留下「・」', () => {
    expect(withAliasHints([{ ...wuchang, subtitle: null }], '武昌市場')[0]?.subtitle).toBe('又稱「武昌市場」');
  });

  it('名稱看得出來、沒有別名（資料庫還沒更新時沒有這一欄）、和別名無關的：原樣；順序與筆數不變', () => {
    const rows = [
      row({ id: 'a', title: '武昌市場', aliases: ['武昌街市場'] }),
      row({ id: 'b', title: '乙攤販集中場' }),
      row({ id: 'c', title: '丙攤販集中場', aliases: ['丁市場'] }),
      wuchang,
    ];
    const out = withAliasHints(rows, '武昌市場');
    expect(out.map((r) => r.id)).toEqual(['a', 'b', 'c', 'w']);
    expect(out.slice(0, 3)).toEqual(rows.slice(0, 3));
    expect(withAliasHints([], '武昌市場')).toEqual([]);
  });
});
