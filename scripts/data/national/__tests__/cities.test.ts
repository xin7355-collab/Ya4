/**
 * 新竹市（hsinchu.ts）、嘉義市（chiayi.ts）的讀法，與資料集座標核對（national.ts 的 coordStreetDistances）。
 * 測試資料照市府清冊實際的寫法縮小；門牌座標是示意的點（放在要測的距離上），不是門牌檔的原值。
 */
import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { type DoorplatePoint, estimateTargets } from '../../taichung/drafts';
import { CHIAYI_MARKETS, CHIAYI_MARKET_DISTRICTS, CHIAYI_NIGHT_MARKETS } from '../chiayi';
import { COUNTY_DATASETS } from '../counties';
import { datasetRecords, exportXmlRecords, staleOverrides } from '../datasets';
import { HCCG_MARKETS, HCCG_STALL_MARKETS, hccgName } from '../hsinchu';
import {
  DATASET_COORD_MAX_STREET_M,
  coordCheckPlans,
  coordStreetDistances,
  coordsFarFromStreets,
  countyContext,
  mergeCandidates,
  nationalPlans,
  parseDistrictBoundaries,
} from '../national';

const SEED = readFileSync(join(__dirname, '../../../../supabase/seed/01_admin_areas.sql'), 'utf8');
const HSINCHU = countyContext('10018');
const CHIAYI = countyContext('10020');
const rcHsinchu = { ctx: HSINCHU, boundaries: parseDistrictBoundaries(SEED, '10018') };
const rcChiayi = { ctx: CHIAYI, boundaries: parseDistrictBoundaries(SEED, '10020') };

/** 52299 的 4 處照實際的寫法（東市場的經度就是資料裡打錯一位的那個）；西市場的經緯度改成寫反、保安改成空白 */
const CHIAYI_ROWS: Record<string, string>[] = [
  { 市場名稱: '北興公有零售市場', 地點: '北興路橋下', 緯度: '23.483295', 經度: '120.443597' },
  { 市場名稱: '西公有零售市場', 地點: '嘉義市國華街245號1、2樓', 緯度: '120.448309', 經度: '23.479235' },
  { 市場名稱: '東公有零售市場', 地點: '位於中正路、忠孝路、光彩街緊鄰本市城隍廟北側；東區公所後側', 緯度: '23.478725', 經度: '120.464429' },
  { 市場名稱: '保安攤販集中場', 地點: '保安一路及保安四路口', 緯度: '', 經度: '' },
  { 市場名稱: '不在對照表的市場', 地點: '某路1號', 緯度: '23.48', 經度: '120.45' },
];
const chiayiMarkets = CHIAYI_MARKETS.read(CHIAYI_ROWS, rcChiayi);

describe('新竹市：公有零售市場名冊（67539）＋攤販市集名冊（67541）', () => {
  // data.gov.tw 品質檢測留的 JSON 副本：最外層就是陣列（照檔案的樣子經過 datasetRecords 讀）
  const MARKETS = datasetRecords(
    '67539.json',
    JSON.stringify([
      { 縣市別代碼: '10018', '地址-行政區域代碼': '10018010', 市場名稱: '新竹市東門公有零售市場', 經營方式: '公有', 地址: '新竹市大同路86號', 營業週期: '每周二~日' },
      { 縣市別代碼: '10018', '地址-行政區域代碼': '10018020', 市場名稱: '中央商場', 經營方式: '公有', 地址: '新竹市中央路3巷1號', 營業週期: '每周二~日' },
      { 縣市別代碼: '10018', '地址-行政區域代碼': '10020010', 市場名稱: '新竹市測試公有零售市場', 經營方式: '公有', 地址: '新竹市某路1號', 營業週期: '每周二~日' },
    ]),
  );
  const STALLS = datasetRecords(
    '67541.json',
    JSON.stringify([
      { 縣市別代碼: '10018', '地址-行政區域代碼': '10018010', 市集名稱: '體育場假日花市攤集區', 經營方式: '公辦民營', 地址: '新竹市體育場周邊土地', 營業週期: '例假日' },
      { 縣市別代碼: '10018', '地址-行政區域代碼': '10018030', 市集名稱: '新竹市測試市集', 經營方式: '公辦民營', 地址: '新竹市某路2號', 營業週期: '看情況' },
    ]),
  );
  const markets = HCCG_MARKETS.read(MARKETS, rcHsinchu);
  const stalls = HCCG_STALL_MARKETS.read(STALLS, rcHsinchu);

  it('優先順序：公有零售市場名冊＞攤販市集名冊（經濟部 59855 不用）', () => {
    expect(COUNTY_DATASETS['10018']?.map((d) => d.id)).toEqual(['67539', '67541']);
  });

  it('名稱開頭的「新竹市」拿掉、原名當別名；只有「新竹市」三個字的不拿（不會變成空名稱）', () => {
    expect(hccgName('新竹市東門公有零售市場')).toEqual({ name: '東門公有零售市場', aliases: ['新竹市東門公有零售市場'] });
    expect(hccgName('中央商場')).toEqual({ name: '中央商場', aliases: [] });
    expect(hccgName('新竹市')).toEqual({ name: '新竹市', aliases: [] });
  });

  it('公有市場：區照 8 碼區碼（別的縣市的區碼不收）；名冊只寫「每周二~日」沒有時間，不做營業時段', () => {
    expect(markets.candidates.map((c) => [c.name, c.district, c.address, c.aliases])).toEqual([
      ['東門公有零售市場', '東區', '新竹市大同路86號', ['新竹市東門公有零售市場']],
      ['中央商場', '北區', '新竹市中央路3巷1號', []],
    ]);
    for (const c of markets.candidates) {
      expect(c).toMatchObject({ legal: '公有市場', kind: '公有市場', sessions: [], coords: null, phone: null });
    }
    expect(markets.skipped).toEqual([{ dataset: '67539', name: '測試公有零售市場', reason: '看不懂行政區代碼「10020010」' }]);
  });

  it('攤販市集：「例假日」→ 每週六、日的假日市集（沒有時間）；看不懂的營業週期記下來', () => {
    expect(stalls.candidates[0]).toMatchObject({ name: '體育場假日花市攤集區', district: '東區', legal: '攤販集中區', kind: '市集場地' });
    expect(stalls.candidates[0]?.sessions).toEqual([
      { sessionType: '假日市集', recurrence: '每週六、日', opensAt: '', closesAt: '', note: '資料寫「例假日」' },
    ]);
    expect(stalls.candidates[1]).toMatchObject({ name: '測試市集', district: '香山區', sessions: [] });
    expect(stalls.notes).toEqual([{ dataset: '67541', name: '測試市集', note: '營業週期「看情況」看不懂，沒有營業時段' }]);
  });
});

describe('嘉義市：公有零售市場（52299）＋經濟部夜市清單（95760）', () => {
  // 95760 嘉義市只有一列（鄉鎮市區空白、地址只寫設攤範圍）；另一列是別的縣市，不收
  const XML = `<?xml version="1.0" encoding="utf-8"?>
<rows>
<row><Col1 name='序號'>37</Col1><Col2 name='縣市'>雲林縣</Col2><Col3 name='鄉鎮市區'>斗南鎮</Col3><Col4 name='夜市名稱'>斗南鎮中興夜市</Col4><Col5 name='地址'>雲林縣斗南鎮明昌中興段</Col5><Col6 name='營業時間'>週六17:00-23:00</Col6></row>
<row><Col1 name='序號'>38</Col1><Col2 name='縣市'>嘉義市</Col2><Col3 name='鄉鎮市區'></Col3><Col4 name='夜市名稱'>文化路設攤區路段</Col4><Col5 name='地址'>自中正路口退縮十公尺處起至垂楊路口退縮十公尺處止。各路口紅線區除外</Col5><Col6 name='營業時間'>自下午5時起至翌日上午6時止</Col6></row>
</rows>
`;
  const night = CHIAYI_NIGHT_MARKETS.read(exportXmlRecords(XML), rcChiayi);

  it('優先順序：公有零售市場＞建設處的設攤路段與攤販集中場（chiayi.test.ts）＞經濟部夜市清單', () => {
    expect(COUNTY_DATASETS['10020']?.map((d) => d.id)).toEqual(['52299', 'chiayi-zones', '95760']);
  });

  it('區照對照表（52299 沒有區欄）；名稱有「攤販集中」的是攤販集中區；地點開頭的「位於」拿掉', () => {
    expect(chiayiMarkets.candidates.map((c) => [c.name, c.district, c.address, c.legal, c.kind])).toEqual([
      ['北興公有零售市場', '西區', '北興路橋下', '公有市場', '公有市場'],
      ['西公有零售市場', '西區', '嘉義市國華街245號1、2樓', '公有市場', '公有市場'],
      ['東公有零售市場', '東區', '中正路、忠孝路、光彩街緊鄰本市城隍廟北側；東區公所後側', '公有市場', '公有市場'],
      ['保安攤販集中場', '西區', '保安一路及保安四路口', '攤販集中區', '市集場地'],
    ]);
    expect(chiayiMarkets.skipped).toEqual([
      { dataset: '52299', name: '不在對照表的市場', reason: expect.stringContaining('CHIAYI_MARKET_DISTRICTS') },
    ]);
    expect(Object.keys(CHIAYI_MARKET_DISTRICTS)).toHaveLength(4);
  });

  it('經緯度要落在那一區才用：寫反、空白、看不懂都改用地點找位置，備註分開寫', () => {
    expect(chiayiMarkets.candidates.map((c) => c.coords)).toEqual([
      { lng: 120.443597, lat: 23.483295 },
      null,
      // 打錯一位的經度還在東區的範圍裡：區的範圍擋不掉，要靠資料集座標核對（下面）
      { lng: 120.464429, lat: 23.478725 },
      null,
    ]);
    expect(chiayiMarkets.notes.map((n) => [n.name, n.note])).toEqual([
      ['西公有零售市場', '經緯度（23.479235, 120.448309）不在西區，改用地點找位置'],
      ['保安攤販集中場', '沒有經緯度，改用地點找位置'],
    ]);
    const odd = CHIAYI_MARKETS.read([{ 市場名稱: '保安攤販集中場', 地點: '保安一路及保安四路口', 緯度: '23度29分', 經度: '120度26分' }], rcChiayi);
    expect(odd.notes.map((n) => n.note)).toEqual(['經緯度「120度26分, 23度29分」看不懂，改用地點找位置']);
  });

  it('區對照表：4 處都對得到；少一處就列出來（轉檔會停）', () => {
    const rows = [...chiayiMarkets.candidates, ...chiayiMarkets.skipped];
    expect(staleOverrides(rows, [CHIAYI_MARKETS])).toEqual([]);
    expect(staleOverrides(rows.filter((r) => r.name !== '保安攤販集中場'), [CHIAYI_MARKETS])).toEqual([
      '區對照表（CHIAYI_MARKET_DISTRICTS）的「保安攤販集中場」對不到 52299 的任何一筆',
    ]);
  });

  it('夜市：「文化路設攤區路段」改叫文化路夜市（原名當別名），地址補成兩個路口之間，區用東區', () => {
    expect(night.candidates).toHaveLength(1);
    expect(night.candidates[0]).toMatchObject({
      name: '文化路夜市',
      aliases: ['文化路設攤區路段'],
      address: '文化路(中正路至垂楊路)',
      district: '東區',
      legal: '合法夜市',
      kind: '夜市',
    });
    expect(night.candidates[0]?.sessions.map((s) => [s.recurrence, s.opensAt, s.closesAt])).toEqual([['每天', '17:00', '06:00']]);
    // 補上的地址要拆得出「路段」（估計位置取兩個路口中間）
    const merged = mergeCandidates([...chiayiMarkets.candidates, ...night.candidates], ['52299', '95760'], CHIAYI);
    const wenhua = merged.venues.find((v) => v.name === '文化路夜市');
    expect(wenhua && nationalPlans(wenhua, CHIAYI).map((p) => p.plan.kind)).toEqual(['segment']);
  });

  it('夜市對照表：經濟部清單沒有這一列（改名或拿掉了）就列出來', () => {
    expect(staleOverrides(night.candidates, [CHIAYI_NIGHT_MARKETS])).toEqual([]);
    expect(staleOverrides([], [CHIAYI_NIGHT_MARKETS])).toEqual([
      '經濟部夜市名稱、地址對照表（CHIAYI_NIGHT_MARKET_FIX）的「文化路夜市」對不到 95760 的任何一筆',
    ]);
  });
});

describe('資料集座標核對：離地址的每一條路都太遠就不用', () => {
  const merged = mergeCandidates(chiayiMarkets.candidates, ['52299'], CHIAYI);
  const east = merged.venues.find((v) => v.name === '東公有零售市場');
  if (!east) throw new Error('測試資料少了東公有零售市場');
  /** 經度改正一位之後（城隍廟北邊） */
  const FIXED = { lng: 120.454429, lat: 23.478725 };
  const pt = (lng: number, lat: number): DoorplatePoint => ({ lng, lat, area: '', lane: '', alley: '', number: '1' });
  /** 中正路、忠孝路在改正後位置旁邊的門牌（離改正後的點 15–90 公尺） */
  const near = new Map([
    ['東區|中正路', [pt(120.4546, 23.479), pt(120.4538, 23.4793)]],
    ['東區|忠孝路', [pt(120.4545, 23.4786)]],
  ]);

  it('要核對的路＝地址拆出來的路（只算有資料集座標的場地）', () => {
    expect([...estimateTargets(coordCheckPlans(merged.venues, CHIAYI)).streets]).toEqual(
      expect.arrayContaining(['東區|中正路', '東區|忠孝路']),
    );
    expect(coordCheckPlans(merged.venues.map((v) => ({ ...v, coords: null })), CHIAYI)).toEqual([]);
  });

  it('東市場的經度打錯一位：離中正路、忠孝路都將近 1 公里 → 不用', () => {
    const checks = coordStreetDistances(east, { streets: near }, CHIAYI);
    expect(checks.map((c) => c.street)).toEqual(['中正路', '忠孝路']);
    for (const c of checks) {
      expect(c.meters).toBeGreaterThan(900);
      expect(c.meters).toBeLessThan(1100);
    }
    expect(coordsFarFromStreets(checks)).toBe(true);
  });

  it('改正之後在路旁 → 照用；只要有一條路近就照用（夜市、攤集區可能跨好幾條路）', () => {
    const fixed = { ...east, coords: FIXED };
    const checks = coordStreetDistances(fixed, { streets: near }, CHIAYI);
    expect(checks).toHaveLength(2);
    for (const c of checks) expect(c.meters).toBeLessThan(100);
    expect(coordsFarFromStreets(checks)).toBe(false);

    const oneFar = new Map(near);
    oneFar.set('東區|忠孝路', [pt(120.47, 23.49)]);
    const mixed = coordStreetDistances(fixed, { streets: oneFar }, CHIAYI);
    expect(mixed.map((c) => c.meters > DATASET_COORD_MAX_STREET_M)).toEqual([false, true]);
    expect(coordsFarFromStreets(mixed)).toBe(false);
  });

  it('沒辦法核對就照用（不猜）：門牌檔裡沒有這幾條路、地址拆不出路、沒有資料集座標', () => {
    expect(coordStreetDistances(east, { streets: new Map() }, CHIAYI)).toEqual([]);
    expect(coordsFarFromStreets([])).toBe(false);
    expect(coordStreetDistances({ ...east, addresses: ['城隍廟北側'] }, { streets: near }, CHIAYI)).toEqual([]);
    expect(coordStreetDistances({ ...east, coords: null }, { streets: near }, CHIAYI)).toEqual([]);
  });

  it('門檻：剛好 300 公尺不算太遠', () => {
    expect(DATASET_COORD_MAX_STREET_M).toBe(300);
    expect(coordsFarFromStreets([{ meters: 300 }])).toBe(false);
    expect(coordsFarFromStreets([{ meters: 301 }])).toBe(true);
    expect(coordsFarFromStreets([{ meters: 301 }, { meters: 300 }])).toBe(false);
  });

  it('一條路有很多門牌也照算（不把整條路展開成函式參數，不會超過呼叫堆疊）', () => {
    const many = Array.from({ length: 200_000 }, (_, i) => pt(120.5 + i * 1e-7, 23.5));
    const checks = coordStreetDistances(east, { streets: new Map([['東區|中正路', many]]) }, CHIAYI);
    expect(checks).toHaveLength(1);
    expect(checks[0]?.meters).toBeGreaterThan(DATASET_COORD_MAX_STREET_M);
  });
});
