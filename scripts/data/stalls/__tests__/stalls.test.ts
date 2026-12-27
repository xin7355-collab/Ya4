/**
 * 攤位清單轉檔（stalls.ts）：四份資料集的讀法、空攤／重複列／黏著地址、名稱註記、對照表。
 * 測試資料照各資料集實際的寫法縮小（臺中 JSON、臺南 CSV 兩個 BOM、臺北千分位與括號註記、臺南空白格）。
 */
import { describe, expect, it } from '@jest/globals';

import { normalizeZh } from '@/lib/normalizeZh';

import { checkStallLists } from '../../bundle/bundle';
import {
  StallDataError,
  TAICHUNG_GOODS_VENUES,
  TAINAN_CATEGORY_SKIPS,
  TAINAN_CATEGORY_VENUES,
  TAINAN_NIGHT_VENUES,
  TAIPEI_CATEGORY_SKIPS,
  TAIPEI_CATEGORY_VENUES,
  cleanHeader,
  cleanLabel,
  convertTaichungGoods,
  convertTainanCategories,
  convertTainanNight,
  convertTaipeiCategories,
  mergeItems,
  parseCount,
  stripGluedAddress,
  taipeiMarketName,
} from '../stalls';

const TODAY = '2026-12-11';

function tc(market: string, id: string, goods: string, note = '-'): Record<string, unknown> {
  return { 序號: 1, 縣市別代碼: '66000', 市場名稱: market, 攤鋪位編號: id, 販售商品: goods, 地址: '臺中市某區某路1號', 備註: note };
}

describe('共用', () => {
  it('mergeItems：臺／台、全半形、空白標點算同一項，顯示最多攤用的寫法，一樣多留先出現的', () => {
    expect(mergeItems(['臺式香腸', '台式香腸', '台式香腸', 'ＱＱ蛋', 'QQ蛋', '地瓜球'])).toEqual([
      ['台式香腸', 3],
      ['ＱＱ蛋', 2],
      ['地瓜球', 1],
    ]);
    // 攤數一樣多依字碼排（輸出固定；乙 U+4E59 在甲 U+7532 前面）
    expect(mergeItems(['甲', '乙'])).toEqual([
      ['乙', 1],
      ['甲', 1],
    ]);
    // 合併後每一項正規化都不同（寫入包不收重複）
    const merged = mergeItems(['豬肉', '豬 肉', '豬肉。', '牛肉']);
    expect(new Set(merged.map(([l]) => normalizeZh(l))).size).toBe(merged.length);
  });

  it('cleanLabel：去空白、只有標點回 null、太長或有控制字元停下來', () => {
    expect(cleanLabel('  地瓜球  ', 'x')).toBe('地瓜球');
    expect(cleanLabel('炸  雞', 'x')).toBe('炸 雞');
    expect(cleanLabel('-', 'x')).toBeNull();
    expect(cleanLabel('', 'x')).toBeNull();
    expect(() => cleanLabel('字'.repeat(41), '第 3 列')).toThrow(/第 3 列.*超過 40 個字/);
    expect(cleanLabel('字'.repeat(40), 'x')).toBe('字'.repeat(40));
    expect(() => cleanLabel('地瓜\u0007球', 'x')).toThrow(StallDataError);
  });

  it('parseCount：空白算 0、千分位、全形數字；其他寫法停下來', () => {
    expect(parseCount('', 'x')).toBe(0);
    expect(parseCount(undefined, 'x')).toBe(0);
    expect(parseCount('1,060', 'x')).toBe(1060);
    expect(parseCount('１２', 'x')).toBe(12);
    expect(() => parseCount('約10', '第 5 列')).toThrow(/第 5 列：「約10」不是攤數/);
    expect(() => parseCount('-1', 'x')).toThrow(StallDataError);
    expect(() => parseCount('5001', 'x')).toThrow(/超過 5000/);
  });

  it('cleanHeader：拿掉每一格開頭的 BOM（臺南的檔案有兩個）', () => {
    expect(cleanHeader(['﻿﻿行政區', ' 夜市名稱 ', '營業項目'])).toEqual(['行政區', '夜市名稱', '營業項目']);
  });
});

describe('臺中市公有零售市場販賣商品清冊（84927）', () => {
  it('空攤、黏著地址、自治會辦公室、完全重複的列', () => {
    const r = convertTaichungGoods([
      tc('霧峰市場', '1', '蔬菜攤臺中市霧峰區中正路958-6號'),
      tc('霧峰市場', '2', '蔬菜攤'),
      tc('霧峰市場', '3', '空攤'),
      tc('霧峰市場', '4', '（已空攤）臺中市霧峰區中正路1號'),
      tc('霧峰市場', '5', '空'),
      tc('霧峰市場', '6', '冷氣空調'),
      tc('霧峰市場', '7', '自治會辦公室'),
      // 東勢第一市場整段重複了一次：同攤號、同備註、同商品只算一次
      tc('東勢第一市場', '1', '豬肉'),
      tc('東勢第一市場', '1', '豬肉'),
      // 同攤號不同區（備註不同）是兩攤
      tc('東勢第一市場', '2', '服飾', 'A區'),
      tc('東勢第一市場', '2', '服飾', 'B區'),
    ]);
    expect(r.list?.kind).toBe('items');
    expect(r.list?.is_complete).toBe(true);
    expect(r.list?.as_of).toBe('2018-04-09');
    const wufeng = r.list?.venues.find((v) => v.name === '霧峰市場');
    expect(wufeng).toEqual({
      name: '霧峰市場',
      district_code: '66000260',
      total_stalls: 3,
      vacant_stalls: 3,
      items: [
        ['蔬菜攤', 2],
        ['冷氣空調', 1],
      ],
    });
    // 東勢第一市場對到現在的「東勢市場」；沒標空攤的市場寫 null（不是 0）
    const dongshi = r.list?.venues.find((v) => v.name === '東勢市場');
    expect(dongshi).toMatchObject({ district_code: '66000100', total_stalls: 3, vacant_stalls: null });
    expect(dongshi?.items).toEqual([
      ['服飾', 2],
      ['豬肉', 1],
    ]);
    expect(r.notes[0]).toContain('重複的列 1 筆不算、空攤 3 攤、不是攤商 1 筆');
    // 空攤先判斷：「（已空攤）臺中市…」算空攤，不算黏著地址
    expect(r.notes[0]).toContain('黏著地址切掉 1 筆');
    expect(checkStallLists([r.list], TODAY)).toEqual([]);
  });

  it('已退租算空攤、社團租用的不算攤；「改賣」寫成現在賣的東西', () => {
    const r = convertTaichungGoods([
      tc('大進市場', '26', '雜貨'),
      tc('大進市場', '27', '雜(已退租)'),
      tc('大進市場', '28', '（已退租）'),
      tc('后里第一公有零售市場', '42', '青菜'),
      tc('后里第一公有零售市場', '43', '青商會租用'),
      tc('南屯市場', 'C006', '牛肉'),
      tc('南屯市場', 'C007', '改賣牛肉'),
      tc('南屯市場', 'C008', '（改賣青菜）'),
    ]);
    const venue = (name: string) => r.list?.venues.find((v) => v.name === name);
    expect(venue('大進市場')).toMatchObject({ total_stalls: 1, vacant_stalls: 2, items: [['雜貨', 1]] });
    expect(venue('后里第一市場')).toMatchObject({ total_stalls: 1, vacant_stalls: null, items: [['青菜', 1]] });
    // 「改賣牛肉」和「牛肉」是同一項
    expect(venue('南屯市場')).toMatchObject({
      total_stalls: 3,
      vacant_stalls: null,
      items: [
        ['牛肉', 2],
        ['青菜', 1],
      ],
    });
    expect(r.notes[0]).toContain('空攤 2 攤、不是攤商 1 筆');
    expect(checkStallLists([r.list], TODAY)).toEqual([]);
  });

  it('stripGluedAddress：從縣市名開始切；開頭就是縣市名的不切', () => {
    expect(stripGluedAddress('成衣臺中市霧峰區中正路958-6號')).toBe('成衣');
    expect(stripGluedAddress('成衣台中市霧峰區')).toBe('成衣');
    expect(stripGluedAddress('臺中市霧峰區中正路1號')).toBe('臺中市霧峰區中正路1號');
    expect(stripGluedAddress('太陽餅')).toBe('太陽餅');
  });

  it('對照表沒有的市場：停下來，不默默略過', () => {
    expect(() => convertTaichungGoods([tc('新開幕市場', '1', '蔬菜')])).toThrow(/對照表沒有「新開幕市場」/);
    expect(() => convertTaichungGoods([tc('', '1', '蔬菜')])).toThrow(/沒有市場名稱/);
  });

  it('整個市場都是空攤：不寫那個市場', () => {
    const r = convertTaichungGoods([tc('追分公有市場', '1', '空攤'), tc('霧峰市場', '1', '蔬菜')]);
    expect(r.list?.venues.map((v) => v.name)).toEqual(['霧峰市場']);
    expect(r.notes).toContain('追分公有市場：沒有寫營業項目的攤，不寫');
  });
});

describe('臺南市已取得許可設置夜市攤位營業項目（128848）', () => {
  const header = ['﻿行政區', '夜市名稱', '營業項目'];

  it('一攤一列 → 每個夜市一份；空攤數不知道（null）', () => {
    const r = convertTainanNight(header, [
      ['67000370', '武聖夜市', '地瓜球'],
      ['67000370', '武聖夜市', '地瓜球'],
      ['67000370', '武聖夜市', ' 臭豆腐 '],
      ['67000370', '武聖夜市', ''],
      ['67000020', '鹽水夜市', '女裝'],
    ]);
    expect(r.list).toMatchObject({ kind: 'items', is_complete: true, as_of: '2025-06-10' });
    expect(r.list?.source.url).toBe('https://data.gov.tw/dataset/128848');
    expect(r.list?.venues).toEqual([
      { name: '鹽水夜市', district_code: '67000020', total_stalls: 1, vacant_stalls: null, items: [['女裝', 1]] },
      {
        name: '武聖夜市',
        district_code: '67000370',
        total_stalls: 3,
        vacant_stalls: null,
        items: [
          ['地瓜球', 2],
          ['臭豆腐', 1],
        ],
      },
    ]);
    expect(r.notes[0]).toContain('沒寫營業項目 1 攤');
    expect(checkStallLists([r.list], TODAY)).toEqual([]);
  });

  it('對照表沒有的夜市、行政區和對照表不同、少了欄位：停下來', () => {
    expect(() => convertTainanNight(header, [['67000320', '花園夜市', '牛排']])).toThrow(/對照表沒有「花園夜市」/);
    expect(() => convertTainanNight(header, [['67000320', '武聖夜市', '牛排']])).toThrow(/行政區是 67000320，對照表寫 67000370/);
    expect(() => convertTainanNight(['行政區', '名稱', '營業項目'], [])).toThrow(/找不到「夜市名稱」欄/);
  });
});

describe('臺北市各區公有零售市(商)場攤位數（130555）', () => {
  const header = ['序號', '行政區', '市場名稱', '總計', '蔬菜（數量）', '青果（數量）', '百貨（數量）', '其他'];

  it('taipeiMarketName：去空白與括號註記、河濱(1)商場→河濱一商場', () => {
    expect(taipeiMarketName(' 蘭州市場')).toBe('蘭州市場');
    expect(taipeiMarketName('大龍市場(108)')).toBe('大龍市場');
    expect(taipeiMarketName('中崙市場(BOT)')).toBe('中崙市場');
    expect(taipeiMarketName('永樂市場（1樓）')).toBe('永樂市場');
    expect(taipeiMarketName('西門商場(店鋪)')).toBe('西門商場');
    expect(taipeiMarketName('河濱(1)商場')).toBe('河濱一商場');
    expect(taipeiMarketName('河濱(2)商場')).toBe('河濱二商場');
  });

  it('分類攤數：0 攤的分類不寫、千分位、兩列對到同一個場地加起來、不寫的列有原因', () => {
    const r = convertTaipeiCategories(header, [
      ['1', '大同區', '永樂市場', '212', '0', '0', '212', '0'],
      ['2', '大同區', '永樂市場(1樓)', '182', '0', '11', '56', '115'],
      ['3', '中正區', '東門市場', '1,060', '364', '5', '0', '691'],
      ['4', '大安區', '南門中繼市場', '258', '19', '2', '50', '187'],
    ]);
    expect(r.list).toMatchObject({ kind: 'categories', is_complete: true, as_of: '2024-12-18' });
    expect(r.list?.venues).toEqual([
      // 東門市場＝現在的東門中繼市場（大安區）
      {
        name: '東門中繼市場',
        district_code: '63000030',
        total_stalls: 1060,
        vacant_stalls: null,
        items: [
          ['其他', 691],
          ['蔬菜', 364],
          ['青果', 5],
        ],
      },
      {
        name: '永樂市場',
        district_code: '63000060',
        total_stalls: 394,
        vacant_stalls: null,
        items: [
          ['百貨', 268],
          ['其他', 115],
          ['青果', 11],
        ],
      },
    ]);
    expect(r.skipped).toEqual([{ name: '南門中繼市場', reason: TAIPEI_CATEGORY_SKIPS['南門中繼市場'] }]);
    expect(r.notes).toContain('永樂市場：資料集有 2 列，加起來寫成一份');
    expect(checkStallLists([r.list], TODAY)).toEqual([]);
  });

  it('各分類加總比總計多、對照表沒有、攤數讀不懂：停下來', () => {
    expect(() => convertTaipeiCategories(header, [['1', '中正區', '華山市場', '3', '2', '2', '0', '0']])).toThrow(/各分類加總 4 比總攤數 3 多/);
    expect(() => convertTaipeiCategories(header, [['1', '中正區', '新市場', '3', '1', '0', '0', '0']])).toThrow(/對照表沒有「新市場」/);
    expect(() => convertTaipeiCategories(header, [['1', '中正區', '華山市場', '三', '1', '0', '0', '0']])).toThrow(/「三」不是攤數/);
  });

  it('總計 0 攤的場地不寫', () => {
    const r = convertTaipeiCategories(header, [['1', '文山區', '景美市場', '0', '0', '0', '0', '0']]);
    expect(r.list).toBeNull();
    expect(r.notes).toContain('景美市場：沒有攤數，不寫');
  });
});

describe('臺南市各區公有零售市場攤位數（142894）', () => {
  const header = ['﻿序號', '市場別', '總出租數[統計]', '水果[攤位數][統計]', '豬肉[攤位數][統計]', '有供現場食用[攤位數][統計]', '其它類[攤位數][統計]'];

  it('分類名稱去掉 [攤位數][統計]、空白格算 0、名冊寫法不同的對到正式資料庫的名稱', () => {
    const r = convertTainanCategories(header, [
      ['1', '學甲公有零售市場', '160', '11', '', '9', '11'],
      ['2', '鹽水美食城', '20', '0', '0', '20', '0'],
      ['3', '楠西公有零售市場', '120', '0', '9', '9', '65'],
    ]);
    expect(r.list).toMatchObject({ kind: 'categories', is_complete: true, as_of: '2025-12-31' });
    expect(r.list?.venues).toEqual([
      { name: '鹽水觀光美食城', district_code: '67000020', total_stalls: 20, vacant_stalls: null, items: [['有供現場食用', 20]] },
      {
        name: '學甲市場公有零售市場',
        district_code: '67000130',
        total_stalls: 160,
        vacant_stalls: null,
        items: [
          ['其它類', 11],
          ['水果', 11],
          ['有供現場食用', 9],
        ],
      },
    ]);
    expect(r.skipped.map((s) => s.name)).toEqual(['楠西公有零售市場']);
    expect(checkStallLists([r.list], TODAY)).toEqual([]);
  });
});

describe('對照表', () => {
  const all: [string, Readonly<Record<string, readonly [string, string]>>, string][] = [
    ['臺中', TAICHUNG_GOODS_VENUES, '66000'],
    ['臺北', TAIPEI_CATEGORY_VENUES, '63000'],
    ['臺南市場', TAINAN_CATEGORY_VENUES, '67000'],
  ];

  it.each(all)('%s：行政區是這個縣市的 8 碼、場地名稱沒有前後空白、同一個場地只對到一次', (_, table, county) => {
    const targets = Object.values(table);
    for (const [name, code] of targets) {
      expect(code).toMatch(new RegExp(`^${county}\\d{3}$`));
      expect(name.trim()).toBe(name);
    }
    const keys = targets.map(([name, code]) => `${code}|${normalizeZh(name)}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('臺南夜市的行政區是臺南市的 8 碼', () => {
    for (const code of Object.values(TAINAN_NIGHT_VENUES)) expect(code).toMatch(/^67000\d{3}$/);
  });

  it('不寫的名稱不在對照表裡（不會一邊寫一邊不寫）', () => {
    for (const name of Object.keys(TAIPEI_CATEGORY_SKIPS)) expect(TAIPEI_CATEGORY_VENUES[name]).toBeUndefined();
    for (const name of Object.keys(TAINAN_CATEGORY_SKIPS)) expect(TAINAN_CATEGORY_VENUES[name]).toBeUndefined();
  });
});
