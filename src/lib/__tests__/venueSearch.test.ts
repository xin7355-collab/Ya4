import { describe, expect, it } from '@jest/globals';

import {
  countyStem,
  decomposeQuery,
  decomposeRank,
  districtShortName,
  searchVenuesLocal,
  type SearchableVenue,
  type SearchPlaces,
} from '@/lib/venueSearch';

/**
 * src/lib/venueSearch.ts 的邊界情況（與 DB 的比較在 searchShared.test.ts，用的是真的縣市與區名）。
 * 這裡用小的假行政區，專測規則本身：簡稱、字數（罕用字）、拆法的條件、範圍篩選、排序與上限。
 */
const PLACES: SearchPlaces = {
  counties: [
    { code: '66000', names: ['臺中市', '台中', '臺中縣'], sort: 9 },
    { code: '67000', names: ['臺南市', '台南'], sort: 15 },
  ],
  districts: [
    { code: '66000020', countyCode: '66000', name: '東區' },
    { code: '66000060', countyCode: '66000', name: '西屯區' },
    { code: '67000370', countyCode: '67000', name: '中西區' },
    { code: '67000020', countyCode: '67000', name: '東區' },
  ],
};

function venue(partial: Partial<SearchableVenue> & Pick<SearchableVenue, 'id' | 'name'>): SearchableVenue {
  return {
    aliases: [],
    address: null,
    venueKind: 'other',
    status: 'published',
    countyCode: '66000',
    districtCode: '66000060',
    countyName: '臺中市',
    districtName: '西屯區',
    lng: 120.6,
    lat: 24.1,
    isDemo: false,
    ...partial,
  };
}

describe('districtShortName', () => {
  it('≥ 3 字、結尾是區鄉鎮市才有簡稱；2 字的東區沒有', () => {
    expect(districtShortName('新莊區')).toBe('新莊');
    expect(districtShortName('臺東市')).toBe('臺東');
    expect(districtShortName('三義鄉')).toBe('三義');
    expect(districtShortName('員林市')).toBe('員林');
    expect(districtShortName('東區')).toBeNull();
    expect(districtShortName('中西區')).toBe('中西');
    // 結尾不是區鄉鎮市
    expect(districtShortName('金門縣')).toBeNull();
  });

  it('依字數（code point）算：罕用字不會被當成 2 個字', () => {
    // U+20BB7「𠮷」在 UTF-16 是 2 個單位
    expect(districtShortName('𠮷區')).toBeNull();
    expect(districtShortName('𠮷𠮷區')).toBe('𠮷𠮷');
  });
});

describe('countyStem', () => {
  it('縣市全名 ≥ 3 字、結尾是市或縣 → 去掉最後一字', () => {
    expect(countyStem('新竹市')).toBe('新竹');
    expect(countyStem('新竹縣')).toBe('新竹');
    expect(countyStem('嘉義市')).toBe('嘉義');
    expect(countyStem('連江縣')).toBe('連江');
    // 其他縣市去字後就是原本的簡稱（臺北＝台北，正規化後相同）
    expect(countyStem('臺北市')).toBe('臺北');
    expect(countyStem('宜蘭縣')).toBe('宜蘭');
  });

  it('不是市／縣結尾、或去字後不到 2 個字（依字數，罕用字算 1 個）：沒有', () => {
    expect(countyStem('東區')).toBeNull();
    expect(countyStem('新莊區')).toBeNull();
    expect(countyStem('台北')).toBeNull();
    expect(countyStem('𠮷縣')).toBeNull();
    expect(countyStem('𠮷𠮷縣')).toBe('𠮷𠮷');
  });
});

describe('decomposeQuery', () => {
  it('空字串沒有拆法；不是縣市／區名開頭、也不是夜市／市場／市集這類結尾的沒有拆法', () => {
    expect(decomposeQuery('', PLACES)).toEqual([]);
    expect(decomposeQuery('廟口', PLACES)).toEqual([]);
  });

  it('「…夜市」「…市場」：前面的字去掉觀光／公有民有零售，至少 2 個字', () => {
    expect(decomposeQuery('六合觀光夜市', PLACES)).toEqual([
      { countyCode: null, districtCode: null, ending: '夜市', stem: '六合', weak: false },
    ]);
    expect(decomposeQuery('水仙宮公有零售市場', PLACES)).toEqual([
      { countyCode: null, districtCode: null, ending: '市場', stem: '水仙宮', weak: false },
    ]);
    // 前面只剩 1 個字、或什麼都不剩（又沒有縣市／區名）：不拆
    expect(decomposeQuery('東夜市', PLACES)).toEqual([]);
    expect(decomposeQuery('觀光夜市', PLACES)).toEqual([]);
    expect(decomposeQuery('夜市', PLACES)).toEqual([]);
  });

  it('「…市集」「…花市」「…玉市」「…漁市」：前面的字去掉假日／農民／創意這類，至少 2 個字', () => {
    for (const [q, ending, stem] of [
      ['花博農民市集', '市集', '花博'],
      ['紅樓創意市集', '市集', '紅樓'],
      ['建國假日花市', '花市', '建國'],
      ['建國玉市', '玉市', '建國'],
      ['旗津觀光漁市', '漁市', '旗津'],
    ] as const) {
      expect(decomposeQuery(q, PLACES)).toEqual([{ countyCode: null, districtCode: null, ending, stem, weak: false }]);
    }
    // 前面只剩 1 個字、或去掉後什麼都不剩（又沒有縣市／區名）：不拆
    for (const q of ['峰市集', '假日農民市集', '市集', '花市']) expect(decomposeQuery(q, PLACES)).toEqual([]);
    // 縣市名＋市集：照原本的「名稱、別名、地址有市集」，再加上那裡所有的市集（weak）
    expect(decomposeQuery('台中假日市集', PLACES)).toEqual([
      { countyCode: null, districtCode: null, ending: '市集', stem: '台中', weak: false },
      { countyCode: '66000', districtCode: null, ending: null, stem: '假日市集', weak: false },
      { countyCode: '66000', districtCode: null, ending: '市集', stem: '', weak: true },
    ]);
  });

  it('縣市名開頭（全名、簡稱、舊名）：剩下的字只在那個縣市找；剩「夜市」時是 weak', () => {
    // 整個關鍵字也照「…夜市」拆一次（名稱有「台中」的夜市）
    expect(decomposeQuery('台中夜市', PLACES)).toEqual([
      { countyCode: null, districtCode: null, ending: '夜市', stem: '台中', weak: false },
      { countyCode: '66000', districtCode: null, ending: '夜市', stem: '', weak: true },
    ]);
    expect(decomposeQuery('台中縣夜市', PLACES)).toContainEqual({
      countyCode: '66000',
      districtCode: null,
      ending: '夜市',
      stem: '',
      weak: true,
    });
    expect(decomposeQuery('台南水仙宮', PLACES)).toEqual([
      { countyCode: '67000', districtCode: null, ending: null, stem: '水仙宮', weak: false },
    ]);
  });

  it('縣市名＋區名、區簡稱開頭；同名的區（東區）各自一個範圍', () => {
    expect(decomposeQuery('台南中西區水仙宮', PLACES)).toEqual([
      { countyCode: '67000', districtCode: null, ending: null, stem: '中西區水仙宮', weak: false },
      { countyCode: '67000', districtCode: '67000370', ending: null, stem: '水仙宮', weak: false },
      { countyCode: '67000', districtCode: '67000370', ending: null, stem: '區水仙宮', weak: false },
    ]);
    expect(decomposeQuery('東區市場', PLACES)).toEqual([
      { countyCode: null, districtCode: null, ending: '市場', stem: '東區', weak: false },
      { countyCode: '66000', districtCode: '66000020', ending: '市場', stem: '', weak: true },
      { countyCode: '67000', districtCode: '67000020', ending: '市場', stem: '', weak: true },
    ]);
  });

  it('同一個開頭對到兩個縣市（新竹市、新竹縣的「新竹」）：兩個縣市各自一個範圍', () => {
    const hsinchu: SearchPlaces = {
      counties: [
        { code: '10018', names: ['新竹市', '新竹'], sort: 5 },
        { code: '10004', names: ['新竹縣', '新竹'], sort: 6 },
      ],
      districts: [
        { code: '10018020', countyCode: '10018', name: '北區' },
        { code: '10004010', countyCode: '10004', name: '竹北市' },
      ],
    };
    expect(decomposeQuery('新竹竹蓮市場', hsinchu)).toEqual([
      { countyCode: null, districtCode: null, ending: '市場', stem: '新竹竹蓮', weak: false },
      { countyCode: '10018', districtCode: null, ending: null, stem: '竹蓮市場', weak: false },
      { countyCode: '10018', districtCode: null, ending: '市場', stem: '竹蓮', weak: false },
      { countyCode: '10004', districtCode: null, ending: null, stem: '竹蓮市場', weak: false },
      { countyCode: '10004', districtCode: null, ending: '市場', stem: '竹蓮', weak: false },
    ]);
    // 開頭＋區名（新竹竹北）只在那個區
    expect(decomposeQuery('新竹竹北夜市', hsinchu)).toContainEqual({
      countyCode: '10004',
      districtCode: '10004010',
      ending: '夜市',
      stem: '',
      weak: true,
    });
  });

  it('縣市／區名後面至少剩 2 個字（依字數，罕用字算 1 個）', () => {
    expect(decomposeQuery('台中廟', PLACES)).toEqual([]);
    expect(decomposeQuery('台中𠮷', PLACES)).toEqual([]);
    expect(decomposeQuery('台中𠮷𠮷', PLACES)).toEqual([
      { countyCode: '66000', districtCode: null, ending: null, stem: '𠮷𠮷', weak: false },
    ]);
  });
});

describe('decomposeRank', () => {
  const night = venue({ id: 'n', name: '六合二路攤販臨時集中場', aliases: ['六合觀光夜市'], venueKind: 'night_market' });

  it('名稱或別名有那幾個字＝3；只是那裡的夜市＝4；範圍外或類型不對＝-1', () => {
    expect(decomposeRank(night, decomposeQuery('六合夜市', PLACES))).toBe(3);
    expect(decomposeRank(night, decomposeQuery('台中夜市', PLACES))).toBe(4);
    expect(decomposeRank(night, decomposeQuery('台南夜市', PLACES))).toBe(-1);
    expect(decomposeRank(night, decomposeQuery('六合市場', PLACES))).toBe(-1);
  });

  it('夜市類看場地類型或名稱有「夜市」；市場類看公有／民有市場或名稱有「市場」', () => {
    const byName = venue({ id: 'x', name: '大坑夜市廣場', venueKind: 'fair_ground' });
    expect(decomposeRank(byName, decomposeQuery('大坑夜市', PLACES))).toBe(3);
    const fair = venue({ id: 'y', name: '大坑市集', venueKind: 'fair_ground' });
    expect(decomposeRank(fair, decomposeQuery('大坑夜市', PLACES))).toBe(-1);
    const market = venue({ id: 'z', name: '第一公有零售市場', venueKind: 'public_market' });
    expect(decomposeRank(market, decomposeQuery('第一市場', PLACES))).toBe(3);
  });

  it('「…市場」「…市集」也找市集場地（攤集區這類），但沒寫市場／市集的排後面＝4；「…夜市」不找', () => {
    const zone = venue({ id: 'z', name: '智光黃昏攤集區', venueKind: 'fair_ground' });
    expect(decomposeRank(zone, decomposeQuery('智光黃昏市場', PLACES))).toBe(4);
    expect(decomposeRank(zone, decomposeQuery('智光市集', PLACES))).toBe(4);
    expect(decomposeRank(zone, decomposeQuery('智光夜市', PLACES))).toBe(-1);
    // 名稱或別名寫著那兩個字＝3
    const named = venue({ id: 'm', name: '重新橋市場', aliases: ['重新橋觀光市集'], venueKind: 'fair_ground' });
    expect(decomposeRank(named, decomposeQuery('重新橋市集', PLACES))).toBe(3);
    expect(decomposeRank(named, decomposeQuery('重新橋公有市場', PLACES))).toBe(3);
    // 不是市集場地、名稱也沒寫：不算
    const temple = venue({ id: 't', name: '智光寺', venueKind: 'temple' });
    expect(decomposeRank(temple, decomposeQuery('智光市場', PLACES))).toBe(-1);
    // 只打「台中市場」「台中市集」（weak）：不把那裡所有的攤集區列出來
    expect(decomposeRank(zone, decomposeQuery('台中市場', PLACES))).toBe(-1);
    expect(decomposeRank(zone, decomposeQuery('台中市集', PLACES))).toBe(-1);
  });

  it('市集名稱裡夾的「農民、假日、創意」不計：名稱與關鍵字都去掉再比', () => {
    const v = venue({ id: 'f', name: '臺北花博農民市集', aliases: ['花博農民市集'], venueKind: 'fair_ground' });
    for (const q of ['花博市集', '花博假日市集', '花博有機農民市集']) expect(decomposeRank(v, decomposeQuery(q, PLACES))).toBe(3);
    // 花市、玉市各找各的字：只是同一個地名的市集場地排後面
    const jade = venue({ id: 'j', name: '建國假日玉市', venueKind: 'fair_ground' });
    expect(decomposeRank(jade, decomposeQuery('建國玉市', PLACES))).toBe(3);
    expect(decomposeRank(jade, decomposeQuery('建國花市', PLACES))).toBe(4);
  });

  it('夜市／市場的拆法不比地址；縣市名開頭的拆法比地址', () => {
    const v = venue({ id: 'a', name: '測地址夜市', address: '臺中市西屯區中山路1號', venueKind: 'night_market' });
    expect(decomposeRank(v, decomposeQuery('中山夜市', PLACES))).toBe(-1);
    expect(decomposeRank(v, decomposeQuery('台中中山路', PLACES))).toBe(3);
  });

  it('名稱與別名之間不會串起來比對成功', () => {
    const v = venue({ id: 'b', name: '甲乙', aliases: ['丙丁夜市'], venueKind: 'night_market' });
    expect(decomposeRank(v, decomposeQuery('乙丙夜市', PLACES))).toBe(-1);
  });
});

describe('searchVenuesLocal', () => {
  it('只回已發佈；縣市篩選；原本的比對（0–2）排在拆解比對前面', () => {
    const venues = [
      venue({ id: '1', name: '西屯觀光夜市', venueKind: 'night_market' }),
      venue({ id: '2', name: '西屯夜市', venueKind: 'night_market', status: 'draft' }),
      venue({ id: '3', name: '逢甲夜市西屯', venueKind: 'night_market' }),
    ];
    // 兩個名稱都有「西屯」的夜市（3）；同字數依名稱字碼順序（西 U+897F 在 逢 U+9022 前面）；草稿不出現
    expect(searchVenuesLocal(venues, '西屯夜市', PLACES).map((r) => [r.id, r.rank])).toEqual([
      ['1', 3],
      ['3', 3],
    ]);
    expect(searchVenuesLocal(venues, '西屯', PLACES).map((r) => [r.id, r.rank])).toEqual([
      ['1', 1],
      ['3', 2],
    ]);
    expect(searchVenuesLocal(venues, '西屯', PLACES, { countyCode: '67000' })).toEqual([]);
  });

  it('路名數字的兩種寫法都找得到，等級與原本的寫法相同', () => {
    const venues = [
      venue({ id: '1', name: '延平北路3段攤販集中場', aliases: ['延三市集'] }),
      venue({ id: '2', name: '大新市場', address: '臺中市南屯區大墩十一街88號', venueKind: 'private_market' }),
      venue({ id: '3', name: '第一市場', venueKind: 'public_market' }),
    ];
    const got = (q: string) => searchVenuesLocal(venues, q, PLACES).map((r) => [r.id, r.rank]);
    expect(got('延平北路3段')).toEqual([['1', 1]]);
    expect(got('延平北路三段')).toEqual([['1', 1]]);
    expect(got('延平北路三段攤販集中場')).toEqual([['1', 0]]);
    expect(got('大墩11街')).toEqual([['2', 2]]);
    expect(got('大墩１１街')).toEqual([['2', 2]]);
    expect(got('第1市場')).toEqual([['3', 0]]);
    // 縣市名開頭的拆法也用每一種寫法
    expect(got('台中大墩11街')).toEqual([['2', 3]]);
    // 打到一半（還沒打「段」）照原本的字比，不會因為換寫法而找不到
    expect(got('延平北路3')).toEqual([['1', 1]]);
    expect(got('延平北路三')).toEqual([]);
  });

  it('別名開頭不算名稱開頭（與 DB 相同：是包含 2）', () => {
    const v = venue({ id: '1', name: '六合二路攤販臨時集中場', aliases: ['六合觀光夜市'], venueKind: 'night_market' });
    expect(searchVenuesLocal([v], '六合觀光', PLACES)[0]?.rank).toBe(2);
    expect(searchVenuesLocal([v], '六合觀光夜市', PLACES)[0]?.rank).toBe(0);
  });

  it('預設 20 筆；關鍵字先去空白、截到 100 字（與 App 送出的相同）', () => {
    const many = Array.from({ length: 30 }, (_, i) => venue({ id: String(i).padStart(2, '0'), name: `市集${String(i).padStart(2, '0')}` }));
    expect(searchVenuesLocal(many, '市集', PLACES)).toHaveLength(20);
    expect(searchVenuesLocal(many, '市集', PLACES, { limit: 3 }).map((r) => r.title)).toEqual(['市集00', '市集01', '市集02']);
    expect(searchVenuesLocal(many, '   ', PLACES)).toEqual([]);
    const long = `市集00${'x'.repeat(200)}`;
    // 截到 100 字後仍然比不到（名稱只有 4 個字）：不會因為超長而出錯
    expect(searchVenuesLocal(many, long, PLACES)).toEqual([]);
  });

  it('同 rank 依縣市排序 → 名稱字數 → 名稱字碼順序 → id', () => {
    const venues = [
      venue({ id: 'c', name: '甲夜市B', countyCode: '67000', districtCode: '67000370' }),
      venue({ id: 'b', name: '甲夜市a' }),
      venue({ id: 'a', name: '甲夜市B' }),
      venue({ id: 'd', name: '甲夜市' }),
    ];
    expect(searchVenuesLocal(venues, '夜市', PLACES).map((r) => r.id)).toEqual(['d', 'a', 'b', 'c']);
  });
});
