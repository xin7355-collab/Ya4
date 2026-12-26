import { describe, expect, it } from '@jest/globals';

import {
  aliasMatcher,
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
    sessionTypes: [],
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

  it('早市、黃昏市場、菜市場、攤販集中場、直銷中心、商場：去掉結尾與不計的字，至少 2 個字', () => {
    const only = (q: string) => decomposeQuery(q, PLACES).map((t) => [t.ending, t.stem]);
    expect(only('東門早市')).toEqual([['早市', '東門']]);
    // 同時符合兩列：黃昏市場、市場（取最好的一級）
    expect(only('東門公有黃昏市場')).toEqual([
      ['黃昏市場', '東門'],
      ['市場', '東門黃昏'],
    ]);
    // 「菜」前面只有 1 個字時，「…市場」那一列去掉結尾是「門菜」這種字，多比一次無妨；「…菜市場」那一列才是要找的
    expect(only('東門菜市場')).toEqual([
      ['市場', '東門菜'],
      ['菜市場', '東門'],
    ]);
    for (const q of ['東門菜市', '東門菜市仔']) expect(only(q)).toEqual([['菜市場', '東門']]);
    expect(only('東門傳統市場')).toContainEqual(['菜市場', '東門']);
    expect(only('東門傳統菜市場')).toContainEqual(['菜市場', '東門']);
    // 攤販集中場的各種寫法：「臨時」在哪裡、「場」或「區」都一樣；前面夾的「市場」「觀光」不計
    for (const q of [
      '中正路攤販集中場',
      '中正路攤販臨時集中場',
      '中正路臨時攤販集中場',
      '中正路攤販集中區',
      '中正路臨時集中場',
      '中正路集中場',
      '中正路攤集區',
      '中正路攤集場',
      '中正路觀光市場攤販集中場',
    ]) {
      expect(only(q)).toEqual([['攤販集中場', '中正路']]);
    }
    for (const q of ['竹圍漁港直銷中心', '竹圍漁港魚貨直銷中心', '竹圍漁港觀光漁產品直銷賣場']) {
      expect(only(q)).toEqual([['直銷中心', '竹圍漁港']]);
    }
    expect(only('公有龍山商場')).toEqual([['商場', '龍山']]);
    // 前面沒字、或只剩 1 個字（又沒有縣市／區名）：不拆
    for (const q of ['早市', '黃昏市場', '菜市場', '傳統市場', '攤販集中場', '臨時攤販集中區', '攤集區', '直銷中心', '商場', '東早市']) {
      expect(only(q).filter(([, stem]) => stem !== '黃昏' && stem !== '傳統')).toEqual([]);
    }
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
    expect(decomposeRank(zone, decomposeQuery('智光市場', PLACES))).toBe(4);
    // 名稱寫著「黃昏」：確定是黃昏市場＝3
    expect(decomposeRank(zone, decomposeQuery('智光黃昏市場', PLACES))).toBe(3);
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

  it('早市、黃昏市場、夜市也看營業時段：有那種時段＝3；不知道是哪一種、整天都開＝4；已經知道是別種＝-1', () => {
    const rank = (q: string, sessionTypes: string[], venueKind = 'public_market') =>
      decomposeRank(venue({ id: 's', name: '東門公有零售市場', venueKind, sessionTypes }), decomposeQuery(q, PLACES));
    expect(rank('東門早市', ['morning_market'])).toBe(3);
    expect(rank('東門早市', ['evening_market', 'morning_market'])).toBe(3);
    expect(rank('東門早市', [])).toBe(4);
    expect(rank('東門早市', ['daytime_market'])).toBe(4);
    for (const t of ['evening_market', 'night_market', 'weekend_fair', 'other']) expect(rank('東門早市', [t])).toBe(-1);
    expect(rank('東門黃昏市場', ['evening_market'])).toBe(3);
    expect(rank('東門黃昏市場', [])).toBe(4);
    expect(rank('東門黃昏市場', ['morning_market'])).toBe(-1);
    // 夜市沒有「可能是」：沒有夜市時段、類型也不是夜市的一律不列
    expect(rank('東門夜市', ['night_market'])).toBe(3);
    for (const st of [[], ['daytime_market'], ['evening_market']]) expect(rank('東門夜市', st)).toBe(-1);
    // 市集場地相同；宮廟這種不是市場也不是市集場地的，有那種時段才算
    expect(rank('東門早市', [], 'fair_ground')).toBe(4);
    expect(rank('東門早市', [], 'temple')).toBe(-1);
    expect(rank('東門早市', ['morning_market'], 'temple')).toBe(3);
    // 只打縣市（weak）：只列確定是的，「可能是」的不列
    expect(rank('台中早市', ['morning_market'])).toBe(4);
    expect(rank('台中早市', [])).toBe(-1);
    expect(rank('台中早市', ['daytime_market'])).toBe(-1);
    // 其他結尾和時段無關
    expect(rank('東門市場', ['evening_market'])).toBe(3);
  });

  it('攤販集中場的各種寫法互通；商場、直銷中心：名稱寫著的確定是，市場與市集場地是「可能是」', () => {
    const zone = venue({ id: 'z', name: '中正路攤販臨時集中場', venueKind: 'fair_ground' });
    for (const q of ['中正路攤販集中場', '中正路攤販集中區', '中正路臨時攤販集中場', '中正路攤集區', '中正路集中場']) {
      expect(decomposeRank(zone, decomposeQuery(q, PLACES))).toBe(3);
    }
    // 名稱沒寫集中場：市集場地、夜市是「可能是」；市場不是
    const kinds = (venueKind: string) =>
      decomposeRank(venue({ id: 'k', name: '中正路甲乙', venueKind }), decomposeQuery('中正路攤販集中場', PLACES));
    expect([kinds('fair_ground'), kinds('night_market'), kinds('public_market'), kinds('temple')]).toEqual([4, 4, -1, -1]);
    const mall = venue({ id: 'm', name: '龍山商場', venueKind: 'public_market' });
    expect(decomposeRank(mall, decomposeQuery('公有龍山商場', PLACES))).toBe(3);
    const market = venue({ id: 'n', name: '龍山市場', venueKind: 'public_market' });
    expect(decomposeRank(market, decomposeQuery('龍山商場', PLACES))).toBe(4);
    // 只打「台中商場」：不把那裡所有的市場列出來
    expect(decomposeRank(market, decomposeQuery('台中商場', PLACES))).toBe(-1);
    const fish = venue({ id: 'f', name: '竹圍漁港魚貨直銷中心', venueKind: 'fair_ground' });
    expect(decomposeRank(fish, decomposeQuery('竹圍漁港直銷中心', PLACES))).toBe(3);
    expect(decomposeRank(market, decomposeQuery('龍山菜市場', PLACES))).toBe(3);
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

  it('暫停營業、已歇業：預設不列；includeClosed 才列，一律排在營業中的後面，每一筆都帶營業狀態', () => {
    const venues = [
      venue({ id: '1', name: '西屯夜市', venueKind: 'night_market', status: 'permanently_closed' }),
      venue({ id: '2', name: '逢甲西屯夜市二館', venueKind: 'night_market' }),
      venue({ id: '3', name: '西屯市場', venueKind: 'public_market', status: 'temporarily_closed' }),
      venue({ id: '4', name: '西屯舊夜市', venueKind: 'night_market', status: 'draft' }),
      venue({ id: '5', name: '西屯併掉的夜市', venueKind: 'night_market', status: 'merged' }),
    ];
    const got = (q: string, includeClosed?: boolean, limit?: number) =>
      searchVenuesLocal(venues, q, PLACES, { includeClosed, limit }).map((r) => [r.id, r.rank, r.status]);
    expect(got('西屯夜市')).toEqual([['2', 2, 'published']]);
    expect(got('西屯夜市', false)).toEqual([['2', 2, 'published']]);
    // 名稱完全符合（0）的歇業場地也排在營業中的（2）後面；草稿、已合併不列
    expect(got('西屯夜市', true)).toEqual([
      ['2', 2, 'published'],
      ['1', 0, 'permanently_closed'],
    ]);
    // 筆數上限先給營業中的
    expect(got('西屯夜市', true, 1)).toEqual([['2', 2, 'published']]);
    // 暫停與歇業之間照原本的順序（rank → 縣市 → 字數 → 字碼：夜 U+591C 在 市 U+5E02 前面），不再分先後
    expect(got('西屯', true)).toEqual([
      ['2', 2, 'published'],
      ['1', 1, 'permanently_closed'],
      ['3', 1, 'temporarily_closed'],
    ]);
  });

  it('只打縣市或區名＋「夜市」「市場」是在找那裡能去的：暫停、歇業的不列；打得出名字才列', () => {
    const venues = [
      venue({ id: '1', name: '逢甲夜市', venueKind: 'night_market' }),
      venue({ id: '2', name: '福星夜市', venueKind: 'night_market', status: 'permanently_closed' }),
    ];
    const got = (q: string) => searchVenuesLocal(venues, q, PLACES, { includeClosed: true }).map((r) => [r.id, r.rank]);
    expect(got('台中夜市')).toEqual([['1', 4]]);
    expect(got('西屯夜市')).toEqual([['1', 4]]);
    expect(got('台中福星夜市')).toEqual([['2', 3]]);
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

describe('aliasMatcher（搜尋結果的「又稱「…」」：名稱看不出為什麼找到它時，寫哪一個別名）', () => {
  const pick = (q: string, name: string, aliases: string[]) => aliasMatcher(q, PLACES)(name, aliases);

  it('名稱沒有、別名有：回那個別名（只打一半、台／臺、開頭的縣市與區名、路名數字的兩種寫法都認得）', () => {
    const name = '南京東路5段59巷27弄攤販集中場';
    expect(pick('武昌市場', name, ['湖光商圈', '武昌市場'])).toBe('武昌市場');
    expect(pick('武昌', name, ['湖光商圈', '武昌市場'])).toBe('武昌市場');
    expect(pick('台中武昌市場', name, ['武昌市場'])).toBe('武昌市場');
    expect(pick('臺中市西屯區武昌市場', name, ['武昌市場'])).toBe('武昌市場');
    expect(pick('重慶路三段夜市', '大橋頭攤販集中場', ['重慶路3段夜市'])).toBe('重慶路3段夜市');
  });

  it('名稱看得出來就不寫：有整個關鍵字、有去掉縣市後剩下的字、有前面的字也寫著那一類（別名剛好一樣也不寫）', () => {
    expect(pick('東門市場', '東門市場美食街', ['東門市場'])).toBeNull();
    expect(pick('台中東門市場', '東門市場美食街', ['台中東門市場'])).toBeNull();
    // 官方名稱夾著的「公有零售」「觀光」不計
    expect(pick('水仙宮市場', '水仙宮公有零售市場', ['水仙宮市場'])).toBeNull();
    expect(pick('饒河夜市', '饒河街觀光夜市', ['饒河夜市'])).toBeNull();
    expect(pick('夜市', '甲夜市', ['乙夜市'])).toBeNull();
  });

  it('名稱只有前面的字、沒寫那一類：寫有寫著那一類的別名；沒有這種別名就不寫', () => {
    expect(pick('六合夜市', '六合二路攤販臨時集中場', ['六合二路', '六合觀光夜市'])).toBe('六合觀光夜市');
    expect(pick('六合夜市', '六合二路攤販臨時集中場', ['六合二路'])).toBeNull();
    expect(pick('前金第一市場', '前金公有零售市場', ['前金市場', '前金第一公有市場'])).toBe('前金第一公有市場');
  });

  it('打縣市或區名＋那一類：名稱沒寫是那一類、別名寫著的才寫（「高雄夜市」裡的「六合二路攤販臨時集中場」）', () => {
    expect(pick('台中夜市', '甲路攤販臨時集中場', ['甲路', '甲觀光夜市'])).toBe('甲觀光夜市');
    expect(pick('台中早市', '甲市場', ['乙早市'])).toBe('乙早市');
    expect(pick('台中夜市', '甲夜市', ['乙夜市'])).toBeNull();
    expect(pick('台中夜市', '甲路攤販臨時集中場', ['甲路'])).toBeNull();
  });

  it('好幾個別名都有：先取和關鍵字完全一樣的，再取字少的，字數一樣取排在前面的', () => {
    const name = '林西路攤販臨時集中場';
    expect(pick('光華', name, ['光華', '光華夜市'])).toBe('光華');
    expect(pick('光華夜市', name, ['光華夜市商圈', '光華夜市'])).toBe('光華夜市');
    expect(pick('光華', name, ['光華臨時攤販集中場', '光華夜市', '光華市場'])).toBe('光華夜市');
  });

  it('不是因為別名找到的（只有地址有）、沒有別名、空的關鍵字：不寫', () => {
    expect(pick('中正路', '第一市場', ['一市仔'])).toBeNull();
    expect(pick('武昌市場', '甲攤販集中場', [])).toBeNull();
    expect(pick('  ', '甲攤販集中場', ['乙夜市'])).toBeNull();
  });
});
