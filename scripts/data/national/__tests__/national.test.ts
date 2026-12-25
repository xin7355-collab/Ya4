/**
 * scripts/data/national 的離線測試（national.ts 共用步驟、datasets.ts 各資料集讀法、report.ts 審核紀錄）。
 *
 * 和臺中轉檔的測試一樣，輸出的 CSV 直接用 App 自己的匯入檢查驗（checkNationalFiles 裡是 prepareVenueImport、
 * prepareSessionImport），不另外抄一份規則。測試資料照市府、經濟部資料實際的寫法縮小（Big5、度分秒寫成小數、
 * 名稱帶管理單位、「下午6時至12時」、「1700-0200」、區名重複的地址…）。
 */
import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { prepareSessionImport } from '@/lib/importSessionCsv';

import {
  type EstimateScan,
  DATASET_COORD_ERROR_M,
  SESSION_CSV_HEADER,
  createDoorplateMatcher,
  toCsvFile,
} from '../../taichung/drafts';
import { COUNTY_DATASETS, DOORPLATE_COLUMNS } from '../counties';
import {
  NTPC_MARKETS,
  NTPC_STALL_ZONES,
  TAIPEI_MARKETS,
  TAIPEI_NIGHT_MARKET_MATCH,
  TAIPEI_PRIVATE_MARKETS,
  TAIPEI_STALL_ZONES,
  TAIPEI_UNLICENSED_ZONES,
  TCMA_SESSIONS,
  datasetRecords,
  decodeDatasetBytes,
  districtInAddress,
  dmsOrDecimal,
  exportXmlRecords,
  jsonRecords,
  moeaNightMarkets,
  nightMarketDays,
  nightMarketSessions,
  sameCounty,
  staleOverrides,
  stallZoneAddress,
  stallZoneCoords,
  stallZoneName,
  tcmaNames,
} from '../datasets';
import {
  type Candidate,
  type NationalEstimate,
  type NationalFile,
  type NationalOutcome,
  type NationalVenue,
  NATIONAL_FOLDERS,
  buildNationalFiles,
  checkNationalFiles,
  classifyOutcomes,
  closerEstimate,
  countyContext,
  districtAt,
  doorplateFormat,
  duplicateProblems,
  estimateNational,
  locateNational,
  mergeCandidates,
  nameKey,
  nationalDoorplateTargets,
  officePhone,
  parseDistrictBoundaries,
  parseTimeRanges,
  recurrenceFromClosedDays,
  sessionTypeOf,
  splitNameAliases,
} from '../national';
import { reviewMarkdown } from '../report';

const TODAY = '2026-12-10';
const TAIPEI = countyContext('63000');
const NEW_TAIPEI = countyContext('65000');
const SEED = readFileSync(join(__dirname, '../../../../supabase/seed/01_admin_areas.sql'), 'utf8');
const TAIPEI_BOUNDARIES = parseDistrictBoundaries(SEED, '63000');
const NEW_TAIPEI_BOUNDARIES = parseDistrictBoundaries(SEED, '65000');
const rcTaipei = { ctx: TAIPEI, boundaries: TAIPEI_BOUNDARIES };
const rcNewTaipei = { ctx: NEW_TAIPEI, boundaries: NEW_TAIPEI_BOUNDARIES };

const codeOf = (name: string) => TAIPEI.districts.find((d) => d.name === name)?.code;
const TCMA_PAGE = (s: string) => `https://www.tcma.gov.taipei/News_Content.aspx?n=1A4C7120ABFD0F9F&sms=26C5BF03E7963F4E&s=${s}`;

// ---------------------------------------------------------------------------
// 測試資料（照實際資料縮小）
// ---------------------------------------------------------------------------

/** 市場處網站整理出來的 JSON（市場名稱、地址、休市日、營業時間原文） */
const TCMA_RECORDS: Record<string, string>[] = [
  {
    title: '臺北市公有東門市場',
    name: '臺北市公有東門中繼市場(原東門市場)',
    address: '臺北市大安區杭州南路二段33號',
    closed: '週一休市',
    hours: '上午7時至下午3時',
    url: TCMA_PAGE('1AE542645ED0222D'),
  },
  {
    title: '臺北市公有景美市場',
    name: '臺北市公有景美市場 （景美市場）',
    address: '臺北市文山區景文街137號',
    closed: '無 休市',
    hours: '上午7時至12時，下午5時至凌晨12時  。',
    url: TCMA_PAGE('39B07916843A3189'),
  },
  {
    title: '臺北市公有雙連市場',
    name: '臺北市公有雙連市場(雙連市場)',
    address: '臺北市大同區民生西路198號',
    closed: '週一休市',
    hours: '24小時',
    url: TCMA_PAGE('45113F039B001621'),
  },
  {
    title: '臺北市公有新生市場',
    name: '臺北市公有新生市場 (新生市場)',
    address: '臺北市中正區新生南路一段134之1號',
    closed: '週六及週日休市',
    hours: '上午9時至晚上8時',
    url: TCMA_PAGE('64C6B455F02DE9DA'),
  },
  {
    title: '臺北市公有錦安市場',
    name: '臺北市公有錦安市場 (錦安市場)',
    address: '臺北市大安區永康街60號',
    closed: '無休市',
    hours: '下午2時30分至晚上8時30分',
    url: TCMA_PAGE('422A61FF6512B5D1'),
  },
  // 網址不是市場處的市場頁：不收（場地頁的出處要點得開）
  { title: '測試', name: '臺北市公有測試市場', address: '臺北市中正區某路1號', closed: '週一休市', hours: '上午7時至下午3時', url: 'http://example.com/a' },
  // 休市日寫法看不懂：收，但沒有時段，審核紀錄有備註
  {
    title: '臺北市公有測試二市場',
    name: '臺北市公有測試二市場',
    address: '臺北市中正區某路2號',
    closed: '隔週週二休市',
    hours: '上午7時至下午3時',
    url: TCMA_PAGE('ABCDEF0123456789'),
  },
];

/** 132159 臺北市民有市場（Big5；地址第二行是「(通訊地址)」） */
const PRIVATE_BIG5_HEX =
  'a6e6ac46b0cf2ca5abb3f5a657bad92ca5abb3f5a661a77d2cc575be51a6ecbcc62cb3c6b5f90d0aaa51a4732caa46aac0a5abb3f52c22bb4fa55fa5abaa51a473b0cfa44bbc77b8f434ac71363932abd136a7cb32b8b90a28b371b054a661a77d29222c38302c0d0aa468aa4c2cab42b941a5abb3f52cbb4fa55fa5aba468aa4cb0cfab42b941b8f43137b8b92c36302cb3a3a7f3b57ba7c7a4a40d0a';

/** 121594 臺北市攤販集中場（已解碼的列） */
const STALL_RECORDS: Record<string, string>[] = [
  { stitle: '大安', xbody: '臨江街', xcreatedDate: '每日', xstartTime: '18:00', xendTime: '00:00', xAddress: '通化街至基隆路口', GTag_longitude: "121°33'18.9", GTag_latitude: "25°01'48.2" },
  { stitle: '大安', xbody: '臨江街日市', xcreatedDate: '每日', xstartTime: '06:00', xendTime: '12:00', xAddress: '通化街至基隆路口', GTag_longitude: "121°33'18.9", GTag_latitude: "25°01'48.2" },
  // 經度寫成度分秒、其實是小數（121.53474）；緯度是真的度分秒
  { stitle: '中正', xbody: '公館夜市', xcreatedDate: '每日', xstartTime: '17:00', xendTime: '00:00', xAddress: '臺北市中正區羅斯福路四段90巷及108巷', GTag_longitude: "121°53'47.4", GTag_latitude: "25°01'39.4" },
  // 兩種讀法都不在文山區（「24°99'08.9」）：改用地址找位置
  { stitle: '文山', xbody: '景美夜市', xcreatedDate: '日', xstartTime: '17:00', xendTime: '00:00', xAddress: '景美街(無名巷起至景興路282巷)與景文街103巷', GTag_longitude: "121°54'17.0", GTag_latitude: "24°99'08.9" },
  { stitle: '大安', xbody: '建國假日玉市(中華玉器藝術文化交流協會)', xcreatedDate: '六日', xstartTime: '09:00', xendTime: '18:00', xAddress: '建國南路高架橋下靠仁愛路、濟南路區段', GTag_longitude: "121°32'18.4", GTag_latitude: "25°02'09.6" },
  { stitle: '大安', xbody: '建國假日玉市(臺北市玉石文物協進會)', xcreatedDate: '六日', xstartTime: '09:00', xendTime: '18:00', xAddress: '建國南路高架橋下靠仁愛路、濟南路區段', GTag_longitude: "121°32'18.4", GTag_latitude: "25°02'09.6" },
  { stitle: '大同', xbody: '寧夏夜市', xcreatedDate: '每日', xstartTime: '18:00', xendTime: '00:00', xAddress: '民生西路至南京西路間', GTag_longitude: "121°30'55.0", GTag_latitude: "25°03'20.9" },
  { stitle: '萬華', xbody: '艋舺夜市(俗稱萬華夜市)', xcreatedDate: '每日', xstartTime: '17:00', xendTime: '00:00', xAddress: '臺北市萬華區西園路至梧州街段', GTag_longitude: "121°49'92.6", GTag_latitude: "25°03'74.7" },
  { stitle: '外星', xbody: '不知道在哪', xcreatedDate: '每日', xstartTime: '17:00', xendTime: '00:00', xAddress: '', GTag_longitude: '', GTag_latitude: '' },
  // 座標是大安區臨江街的，資料卻寫北投：兩種讀法都不在北投區
  { stitle: '北投', xbody: '北投測試街', xcreatedDate: '每日', xstartTime: '17:00', xendTime: '00:00', xAddress: '臺北市北投區測試街', GTag_longitude: "121°33'18.9", GTag_latitude: "25°01'48.2" },
];

/** 95760 經濟部夜市清單（匯出的 XML；最後一列是空白、再來是註解列） */
const MOEA_XML = `<?xml version="1.0" encoding="utf-8"?>
<rows>
<row><Col1 name='序號'>5</Col1><Col2 name='縣市'>臺北市</Col2><Col3 name='鄉鎮市區'>大安區</Col3><Col4 name='夜市名稱'>臨江街臨時攤販集中場</Col4><Col5 name='地址'>臺北市大安區臨江街(通化街至基隆路口)</Col5><Col6 name='營業時間'>18-24</Col6></row>
<row><Col1 name='序號'>10</Col1><Col2 name='縣市'>臺北市</Col2><Col3 name='鄉鎮市區'>大同區</Col3><Col4 name='夜市名稱'>寧夏路臨時攤販集中場</Col4><Col5 name='地址'>臺北市大同區寧夏路</Col5><Col6 name='營業時間'>18-24</Col6></row>
<row><Col1 name='序號'>13</Col1><Col2 name='縣市'>臺北市</Col2><Col3 name='鄉鎮市區'>中正區</Col3><Col4 name='夜市名稱'>南機場臨時攤販集中場</Col4><Col5 name='地址'>臺北市中正區中華路二段307巷至315巷之易牙巷</Col5><Col6 name='營業時間'>5-24</Col6></row>
<row><Col1 name='序號'>16</Col1><Col2 name='縣市'>新北市</Col2><Col3 name='鄉鎮市區'>樹林區</Col3><Col4 name='夜市名稱'>興仁夜市</Col4><Col5 name='地址'>新北市樹林區興仁街</Col5><Col6 name='營業時間'>17-24 除一、二</Col6></row>
<row><Col1 name='序號'>18</Col1><Col2 name='縣市'>新北市</Col2><Col3 name='鄉鎮市區'>汐止區</Col3><Col4 name='夜市名稱'>觀光夜市</Col4><Col5 name='地址'>新北市汐止區水源路一段至新興路之臺鐵橋下</Col5><Col6 name='營業時間'>下午5點至晚上11點，週一休市</Col6><Col7 name='備註'/></row>
<row><Col1 name='序號'></Col1><Col2 name='縣市'></Col2><Col3 name='鄉鎮市區'></Col3><Col4 name='夜市名稱'></Col4></row>
<row><Col1 name='序號'>※註：資料來源為各縣市政府 &amp; 本部整理</Col1></row>
</rows>
`;

/** 125838 新北市公有攤販集中場清冊（名稱欄是「public_open－air_market」） */
const NTPC_STALL_RECORDS: Record<string, string>[] = [
  { item: '1', 'public_open－air_market': '汐止林森攤集區', county: '新北市', countycode: '65000', town: '汐止區', areacode: '65000110', address: '新北市汐止國道三號舊庄高架橋下', phone: '(02)86462231', types: '早市' },
  { item: '3', 'public_open－air_market': '汐止觀光攤集區', county: '新北市', countycode: '65000', town: '汐止區', areacode: '65000110', address: '新北市汐止區水源路一段至新興路之台鐵橋下', phone: '(02)86462231', types: '夜市' },
];

/** 125863 新北市公有市場及超市清冊（item 欄有 tab；超市、店家不收；區名重複的地址） */
const NTPC_MARKET_RECORDS: Record<string, string>[] = [
  { item: '19\t', name: '林森攤販集中區', county: '新北市', countycode: '65000', town: '汐止區', areacode: '65000110', address: '汐止國道高速公路高架橋下(15K+265至15K+397) ', phone: '(02)86462231', types: '早市' },
  { item: '20\t', name: '觀光攤販集中區', county: '新北市', countycode: '65000', town: '汐止區', areacode: '65000110', address: '新北市汐止區水源路一段至新興路之臺鐵橋下', phone: '(02)86462351', types: '夜市' },
  { item: '24', name: '東勢公有市場', county: '新北市', countycode: '65000', town: '林口區', areacode: '65000170', address: '新北市林口區林口區麗園一街35號', phone: '(02)29004000', types: '早市' },
  { item: '35\t', name: '安康公有市場', county: '新北市', countycode: '65000', town: '新店區', areacode: '65000060', address: '新北市新店區安康路二段120號', phone: '', types: '超市' },
  { item: '49\t', name: '五股公有零售市場', county: '新北市', countycode: '65000', town: '五股區', areacode: '65000150', address: '新北市五股區工商路3號', phone: '0912345678', types: '早、午市' },
];

function venue(over: Partial<NationalVenue> & Pick<NationalVenue, 'name'>): NationalVenue {
  return {
    id: 'N001',
    aliases: [],
    district: '大安區',
    addresses: ['臺北市大安區臨江街'],
    legal: '攤販集中區',
    kind: '市集場地',
    sessions: [],
    coords: null,
    phone: null,
    dataset: '121594',
    source: TAIPEI_STALL_ZONES.source,
    sessionDataset: null,
    sessionSource: null,
    datasets: ['121594'],
    ...over,
  };
}

// ---------------------------------------------------------------------------
// 讀檔
// ---------------------------------------------------------------------------

describe('讀檔：編碼、匯出的 XML／JSON', () => {
  it('UTF-8（含 BOM）照讀；不是 UTF-8 的試 Big5', () => {
    const utf8 = decodeDatasetBytes(new TextEncoder().encode('﻿名稱\r\n臺北市'));
    expect(utf8).toEqual({ text: '名稱\r\n臺北市', encoding: 'UTF-8' });
    const big5 = decodeDatasetBytes(new Uint8Array(Buffer.from(PRIVATE_BIG5_HEX, 'hex')));
    expect(big5).toMatchObject({ encoding: 'Big5' });
    expect('text' in big5 && big5.text.startsWith('行政區,市場名稱,市場地址')).toBe(true);
  });

  it('不讓亂碼進資料：Node 的 Big5 解碼器不擋的位元組（0xFF、0x80、造字區）也要停下來，說第幾行', () => {
    // 0xFF 在 Big5 不合法，Node 卻解成 U+F8F8，不會丟錯
    expect(decodeDatasetBytes(new Uint8Array([0x41, 0xff, 0xff, 0x42]))).toEqual({
      problem: '不是 UTF-8；當成 Big5 讀，第 1 行有 App 顯示不出來的字（U+F8F8）：可能是 Big5 造字，或根本不是 Big5',
    });
    expect(decodeDatasetBytes(new Uint8Array([0x41, 0x0a, 0x80, 0x42]))).toEqual({
      problem: '不是 UTF-8；當成 Big5 讀，第 2 行有 App 顯示不出來的字（U+0080）：可能是 Big5 造字，或根本不是 Big5',
    });
    // 造字區 0xFEFE → U+E310
    expect(decodeDatasetBytes(new Uint8Array([0xa4, 0x40, 0xfe, 0xfe]))).toMatchObject({ problem: expect.stringContaining('U+E310') });
    // 斷在一半的 Big5 字：Node 會丟錯
    expect(decodeDatasetBytes(new Uint8Array([0x41, 0xa4]))).toEqual({ problem: '不是 UTF-8 也不是 Big5，可能下載壞了' });
    // UTF-8 裡已經有 U+FFFD：來源本身壞了
    expect(decodeDatasetBytes(new TextEncoder().encode('名稱\n臺�市'))).toEqual({
      problem: '是 UTF-8，但第 2 行有 App 顯示不出來的字（U+FFFD）',
    });
  });

  it('data.gov.tw 匯出的 XML：欄名在 name 屬性、空值自閉合、實體字元還原；空白列與註解列也會讀出來（交給讀法略過）', () => {
    const rows = exportXmlRecords(MOEA_XML);
    expect(rows).toHaveLength(7);
    expect(rows[0]).toMatchObject({ 縣市: '臺北市', 夜市名稱: '臨江街臨時攤販集中場', 營業時間: '18-24' });
    expect(rows[4]?.['備註']).toBe('');
    expect(rows[6]?.['序號']).toBe('※註：資料來源為各縣市政府 & 本部整理');
  });

  it('JSON 陣列：值都變成字串；不是陣列、陣列裡有不是物件的東西就停', () => {
    expect(jsonRecords('[{"a":" x ","b":3,"c":null}]')).toEqual([{ a: 'x', b: '3', c: '' }]);
    expect(() => jsonRecords('{"a":1}')).toThrow('JSON 不是陣列');
    expect(() => jsonRecords('[1]')).toThrow('不是物件');
    expect(datasetRecords('x.json', '[{"a":"1"}]')).toEqual([{ a: '1' }]);
    expect(datasetRecords('x.csv', 'a,b\r\n1,2\r\n')).toEqual([{ a: '1', b: '2' }]);
    expect(() => datasetRecords('x.xlsx', '')).toThrow('只認得');
  });
});

// ---------------------------------------------------------------------------
// 營業時段
// ---------------------------------------------------------------------------

describe('營業時間的文字 → 時段', () => {
  it.each([
    ['上午7時至下午3時', [['07:00', '15:00']]],
    ['上午6時30分至下午2時', [['06:30', '14:00']]],
    ['下午2時30分至晚上8時30分', [['14:30', '20:30']]],
    // 後面沒寫上下午、又比前面早：跟著前面的下午，12 時是午夜
    ['下午6時至12時', [['18:00', '00:00']]],
    ['每日下午4時至12時', [['16:00', '00:00']]],
    // 隔天
    ['每日下午5時至翌日凌晨3時止', [['17:00', '03:00']]],
    ['每日下午4時至次日凌晨1時', [['16:00', '01:00']]],
    ['自下午5時起至翌日上午6時止', [['17:00', '06:00']]],
    // 兩段
    ['上午7時至12時，下午5時至凌晨12時', [['07:00', '12:00'], ['17:00', '00:00']]],
    // 數字寫法
    ['06:00-12:00', [['06:00', '12:00']]],
    ['星期三 18:00-24:00', [['18:00', '00:00']]],
    ['1700-0200', [['17:00', '02:00']]],
    ['1000~2400', [['10:00', '00:00']]],
  ])('%s', (raw, want) => {
    expect(parseTimeRanges(raw).map((r) => [r.opensAt, r.closesAt])).toEqual(want);
  });

  it('時段類型：週末晚上的夜市還是夜市；週末白天才是假日市集', () => {
    expect(sessionTypeOf('18:00', '00:00', true)).toBe('夜市');
    expect(sessionTypeOf('17:00', '23:30')).toBe('夜市');
    expect(sessionTypeOf('09:00', '18:00', true)).toBe('假日市集');
    expect(sessionTypeOf('14:30', '20:30')).toBe('黃昏市場');
    expect(sessionTypeOf('06:00', '12:00')).toBe('早市');
    expect(sessionTypeOf('08:00', '18:00')).toBe('日間市場');
    // 白天開到隔天凌晨（西門商場 10:00–02:00）不是夜市
    expect(sessionTypeOf('10:00', '02:00')).toBe('日間市場');
  });

  it('休市日 → 營業日；隔週、部分攤商這種看不懂的回傳 null', () => {
    expect(recurrenceFromClosedDays('週一休市')).toBe('每天（週一公休）');
    expect(recurrenceFromClosedDays('星期一 休市')).toBe('每天（週一公休）');
    expect(recurrenceFromClosedDays('無 休市')).toBe('每天');
    expect(recurrenceFromClosedDays('週六及週日休市')).toBe('每週一、二、三、四、五');
    expect(recurrenceFromClosedDays('隔週週二休市')).toBeNull();
    expect(recurrenceFromClosedDays('日市週一，夜市無休市')).toBeNull();
  });

  it('經濟部夜市清單的營業日：區間（可以跨週日）、除外、例假日、只寫星期', () => {
    expect(nightMarketDays('17-24 除一、二')).toEqual({ recurrence: '每週三、四、五、六、日', note: '' });
    expect(nightMarketDays('下午5點至晚上11點，週一休市')).toEqual({ recurrence: '每天（週一公休）', note: '' });
    expect(nightMarketDays('周四至周日1700-0200')).toEqual({ recurrence: '每週四、五、六、日', note: '' });
    expect(nightMarketDays('週五至週一')).toEqual({ recurrence: '每週一、五、六、日', note: '' });
    // 「~」「-」「到」也是區間（新竹市公有零售市場名冊的「每周二~日」）；只認「至」時會變成只有週二
    expect(nightMarketDays('每周二~日')).toEqual({ recurrence: '每天（週一公休）', note: '' });
    expect(nightMarketDays('週一～週五')).toEqual({ recurrence: '每週一、二、三、四、五', note: '' });
    expect(nightMarketDays('週六-日 10:00-18:00')).toEqual({ recurrence: '每週六、日', note: '' });
    expect(nightMarketDays('週三到五')).toEqual({ recurrence: '每週三、四、五', note: '' });
    expect(nightMarketDays('每星期二、四、五、六下午6時至12時')?.recurrence).toBe('每週二、四、五、六');
    expect(nightMarketDays('例假日1000-1900')).toEqual({ recurrence: '每週六、日', note: '資料寫「例假日」' });
    expect(nightMarketDays('每日16時至24時')?.recurrence).toBe('每天');
    expect(nightMarketDays('16-24')).toBeNull();
  });

  it('經濟部夜市清單的營業時間 → 時段（沒寫星期的看名稱、再沒有就當每天，都寫在備註）', () => {
    expect(nightMarketSessions('16-24').sessions).toEqual([
      {
        sessionType: '夜市',
        recurrence: '每天',
        opensAt: '16:00',
        closesAt: '00:00',
        note: '經濟部資料只寫營業時間、沒寫營業日（本站當作每天），請向管理單位確認',
      },
    ]);
    expect(nightMarketSessions('0800-2100', '瑞穗週二夜市').sessions).toEqual([
      expect.objectContaining({ recurrence: '每週二', opensAt: '08:00', closesAt: '21:00', sessionType: '夜市' }),
    ]);
    expect(nightMarketSessions('0800-2100', '瑞穗週二夜市').sessions[0]?.note).toContain('照名稱當作每週二');
    // 「17:00PM | 01:00AM」（中壢）
    expect(nightMarketSessions('17:00PM | 01:00AM').sessions[0]).toMatchObject({ opensAt: '17:00', closesAt: '01:00' });
    // 漏了「至」：「下午17時23時」
    expect(nightMarketSessions('每週五 (下午17時23時)').sessions[0]).toMatchObject({
      recurrence: '每週五',
      opensAt: '17:00',
      closesAt: '23:00',
      note: '',
    });
    // 只寫星期：時間空白的夜市時段
    expect(nightMarketSessions('每週四晚上').sessions[0]).toMatchObject({ recurrence: '每週四', opensAt: '', closesAt: '', sessionType: '夜市' });
    expect(nightMarketSessions('每周三、五、六').sessions[0]).toMatchObject({ recurrence: '每週三、五、六', opensAt: '' });
    expect(nightMarketSessions('24小時').sessions[0]?.note).toContain('24 小時營業');
    // 白天收的照時間判斷；例假日白天是假日市集
    expect(nightMarketSessions('1000-2000').sessions[0]?.sessionType).toBe('日間市場');
    expect(nightMarketSessions('例假日1000-1900').sessions[0]?.sessionType).toBe('假日市集');
    expect(nightMarketSessions('夜間')).toEqual({ sessions: [], problem: '營業時間「夜間」看不懂' });
    expect(nightMarketSessions('')).toEqual({ sessions: [], problem: '沒寫營業時間' });
  });

  it('轉出來的營業日、時間都過得了 App 的時段匯入檢查', () => {
    const samples = ['16-24', '17-24 除一、二', '下午5點至晚上11點，週一休市', '周四至周日1700-0200', '每週四晚上', '例假日1000-1900', '24小時'];
    const rows = samples.flatMap((s) =>
      nightMarketSessions(s).sessions.map((x) => ['', '測試夜市', '臺北市大安區', x.sessionType, x.recurrence, x.opensAt, x.closesAt, x.note]),
    );
    const plan = prepareSessionImport(toCsvFile([[...SESSION_CSV_HEADER], ...rows]).replace(/^﻿/, ''), TODAY);
    expect(plan.ok && plan.plan.issues).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 名稱
// ---------------------------------------------------------------------------

describe('名稱：別名與合併用的名稱鍵', () => {
  it('括號：俗稱、原名是別名；管理單位、地標、重複的名稱不要', () => {
    expect(splitNameAliases('艋舺夜市(俗稱萬華夜市)')).toEqual({ name: '艋舺夜市', aliases: ['萬華夜市'] });
    expect(splitNameAliases('華西街(華西街商圈區協會)')).toEqual({ name: '華西街', aliases: [] });
    expect(splitNameAliases('厚德公有市場(原:忠厚)')).toEqual({ name: '厚德公有市場', aliases: ['忠厚'] });
    // 括號在中間：原名接上括號後面的字
    expect(splitNameAliases('中正(原:南門)市場')).toEqual({ name: '中正市場', aliases: ['南門市場'] });
    expect(splitNameAliases('遼寧街〈朱崙公園〉')).toEqual({ name: '遼寧街', aliases: [] });
  });

  it('市場處的名稱拿掉「臺北市公有」，括號裡的另一個名稱與頁面標題當別名', () => {
    expect(tcmaNames('臺北市公有東門中繼市場(原東門市場)', '臺北市公有東門市場')).toEqual({ name: '東門中繼市場', aliases: ['東門市場'] });
    expect(tcmaNames('台北松江路命理街(行天宮旁地下街/松江路命理街)', '台北松江路命理街')).toEqual({
      name: '松江路命理街',
      aliases: ['行天宮旁地下街'],
    });
    expect(tcmaNames('臺北市公有景美市場 （景美市場）', '臺北市公有景美市場')).toEqual({ name: '景美市場', aliases: [] });
  });

  it('名稱鍵：拿掉開頭的區名與類型字；拿完只剩「市場」這種的不拿區名（士林市場≠同區別的市場）', () => {
    const k = (n: string, ctx = NEW_TAIPEI) => nameKey(n, ctx);
    expect(k('汐止林森攤集區')).toBe(k('林森攤販集中區'));
    expect(k('汐止觀光攤集區')).toBe(k('觀光攤販集中區'));
    expect(k('觀光攤販集中區')).toBe(k('觀光夜市'));
    expect(k('樹林保安攤集區')).toBe(k('保安攤販集中區'));
    expect(k('臨江街攤販集中場', TAIPEI)).toBe(k('臨江街臨時攤販集中場', TAIPEI));
    expect(k('士林市場', TAIPEI)).not.toBe(k('市場', TAIPEI));
    expect(k('士林市場', TAIPEI)).not.toBe(k('士林夜市', TAIPEI));
    expect(k('景美市場', TAIPEI)).not.toBe(k('景美夜市', TAIPEI));
    expect(k('中山市場', TAIPEI)).not.toBe(k('中山大樓', TAIPEI));
    expect(k('臺北市公有零售大龍市場', TAIPEI)).toBe(k('大龍市場', TAIPEI));
  });
});

// ---------------------------------------------------------------------------
// 各資料集的讀法
// ---------------------------------------------------------------------------

describe('臺北市：市場處網站', () => {
  const out = TAIPEI_MARKETS.read(TCMA_RECORDS, rcTaipei);

  it('一個市場一個資料來源（場地頁點出處到那個市場的頁面）；網址不對的不收', () => {
    expect(out.candidates.map((c) => c.name)).toEqual(['東門中繼市場', '景美市場', '雙連市場', '新生市場', '錦安市場', '測試二市場']);
    expect(out.candidates[0]?.source).toEqual({
      kind: 'official_site',
      title: '臺北市市場處「傳統市(商)場」：東門中繼市場',
      publisher: '臺北市市場處',
      url: TCMA_PAGE('1AE542645ED0222D'),
    });
    expect(out.skipped).toEqual([{ dataset: 'tcma', name: '測試市場', reason: '頁面網址不是市場處網站的市場頁（http://example.com/a）' }]);
  });

  it('營業時間：一般的自動轉；對照表裡的照表（雙連市場 24 小時）；看不懂的不猜、留備註', () => {
    const sessions = (name: string) => out.candidates.find((c) => c.name === name)?.sessions;
    expect(sessions('東門中繼市場')).toEqual([{ sessionType: '早市', recurrence: '每天（週一公休）', opensAt: '07:00', closesAt: '15:00', note: '' }]);
    expect(sessions('景美市場')?.map((s) => [s.sessionType, s.recurrence, s.opensAt, s.closesAt])).toEqual([
      ['早市', '每天', '07:00', '12:00'],
      ['夜市', '每天', '17:00', '00:00'],
    ]);
    expect(sessions('雙連市場')).toEqual([{ sessionType: '其他', recurrence: '每天（週一公休）', opensAt: '', closesAt: '', note: '24 小時營業' }]);
    expect(sessions('新生市場')?.[0]?.recurrence).toBe('每週一、二、三、四、五');
    expect(sessions('錦安市場')?.[0]?.sessionType).toBe('黃昏市場');
    expect(sessions('測試二市場')).toEqual([]);
    expect(out.notes).toEqual([expect.objectContaining({ name: '測試二市場' })]);
  });

  it('對照表（TCMA_SESSIONS）的每個市場轉出來都過得了 App 的時段匯入檢查', () => {
    const records = Object.keys(TCMA_SESSIONS).map((name, i) => ({
      title: `臺北市公有${name}`,
      name: `臺北市公有${name}`,
      address: '臺北市中正區羅斯福路一段8號',
      closed: '',
      hours: '',
      url: TCMA_PAGE(`A${String(i).padStart(15, '0')}`),
    }));
    const read = TAIPEI_MARKETS.read(records, rcTaipei);
    expect(read.notes).toEqual([]);
    const rows = read.candidates.flatMap((c) =>
      c.sessions.map((s) => ['', c.name, '臺北市中正區', s.sessionType, s.recurrence, s.opensAt, s.closesAt, s.note]),
    );
    expect(rows.length).toBeGreaterThanOrEqual(Object.keys(TCMA_SESSIONS).length);
    const plan = prepareSessionImport(toCsvFile([[...SESSION_CSV_HEADER], ...rows]).replace(/^﻿/, ''), TODAY);
    expect(plan.ok && plan.plan.issues).toEqual([]);
    // 全部對得到：沒有過期的對照表
    expect(staleOverrides(read.candidates, [TAIPEI_MARKETS])).toEqual([]);
  });

  it('對照表對不到資料（官網改了名稱）時列出來', () => {
    expect(staleOverrides(out.candidates, [TAIPEI_MARKETS])).toContain('市場處營業時間對照表（TCMA_SESSIONS）的「西門商場」對不到 tcma 的任何一筆');
  });
});

describe('臺北市：民有市場（132159，Big5）', () => {
  it('地址只取第一行（第二行是通訊地址）；程序中的備註列在審核紀錄', () => {
    const decoded = decodeDatasetBytes(new Uint8Array(Buffer.from(PRIVATE_BIG5_HEX, 'hex')));
    const out = TAIPEI_PRIVATE_MARKETS.read(datasetRecords('132159.csv', 'text' in decoded ? decoded.text : ''), rcTaipei);
    expect(out.candidates.map((c) => [c.name, c.district, c.address, c.legal, c.kind])).toEqual([
      ['東社市場', '松山區', '臺北市松山區八德路4段692巷6弄2號', '民有市場', '民有市場'],
      ['雨農市場', '士林區', '臺北市士林區雨農路17號', '民有市場', '民有市場'],
    ]);
    expect(out.notes).toEqual([{ dataset: '132159', name: '雨農市場', note: '備註：都更程序中' }]);
  });
});

describe('臺北市：攤販集中場（121594）', () => {
  const out = TAIPEI_STALL_ZONES.read(STALL_RECORDS, rcTaipei);
  const byName = (name: string) => out.candidates.filter((c) => c.name === name);

  it('名稱只寫路名的補上「攤販集中場」；「日市」是同一個地方的白天時段；管理單位的括號不要', () => {
    expect(stallZoneName('臨江街日市')).toEqual({
      name: '臨江街攤販集中場',
      base: '臨江街',
      aliases: [],
      daySession: true,
      unlicensed: true,
    });
    expect(stallZoneName('士林夜市').name).toBe('士林夜市');
    expect(stallZoneName('民生西路45巷(俗稱雙連市集)')).toMatchObject({ name: '民生西路45巷攤販集中場', aliases: ['雙連市集'] });
    expect(byName('臨江街攤販集中場')).toHaveLength(2);
    expect(byName('建國假日玉市')).toHaveLength(2);
    expect(byName('建國假日玉市')[0]?.aliases).toEqual([]);
  });

  it('市場處寫明是「無證攤販聚集區」的標合法性未查證，其他才是攤販集中區；名單的名稱都要對得到資料', () => {
    expect(TAIPEI_UNLICENSED_ZONES).toHaveLength(11);
    expect(byName('公館夜市').map((c) => c.legal)).toEqual(['合法性未查證']);
    expect(byName('景美夜市').map((c) => c.legal)).toEqual(['合法性未查證']);
    // 名稱後面有括號的也要認得（「艋舺夜市(俗稱萬華夜市)」）
    expect(byName('艋舺夜市').map((c) => c.legal)).toEqual(['合法性未查證']);
    expect(byName('寧夏夜市').map((c) => c.legal)).toEqual(['攤販集中區']);
    // 臨江街：夜市是公告設置的攤販集中場，日市是無證聚集區
    expect(byName('臨江街攤販集中場').map((c) => [c.sessions[0]?.sessionType, c.legal])).toEqual([
      ['夜市', '攤販集中區'],
      ['早市', '合法性未查證'],
    ]);
    // 測試資料只有名單裡的 4 處：其他 7 處要列出來（真的資料少了一處，轉檔會停）
    const stale = staleOverrides(out.candidates, [TAIPEI_STALL_ZONES]);
    expect(stale).toHaveLength(7);
    expect(stale).toContain('無證攤販聚集區名單（TAIPEI_UNLICENSED_ZONES）的「士林夜市」對不到 121594 的任何一筆');
  });

  it('地址只寫起訖的補上路名；寧夏夜市補「寧夏路」', () => {
    expect(stallZoneAddress('廣州街', '梧州街至環河南路間')).toBe('廣州街（梧州街至環河南路間）');
    expect(stallZoneAddress('寧夏夜市', '民生西路至南京西路間')).toBe('寧夏路（民生西路至南京西路間）');
    expect(stallZoneAddress('公館夜市', '臺北市中正區羅斯福路四段90巷及108巷')).toBe('臺北市中正區羅斯福路四段90巷及108巷');
    expect(stallZoneAddress('臨江街', '臨江街(通化街至基隆路口)')).toBe('臨江街(通化街至基隆路口)');
  });

  it('座標：度分秒與「其實是小數」兩種讀法成對試，落在那一區的才用', () => {
    expect(dmsOrDecimal("121°29'51.4").dms).toBeCloseTo(121.497611, 6);
    expect(dmsOrDecimal("121°49'92.6")).toEqual({ dms: null, decimal: 121.49926 });
    expect(dmsOrDecimal('121.5')).toEqual({ dms: null, decimal: null });
    // 臨江街：真的度分秒
    expect(byName('臨江街攤販集中場')[0]?.coords?.lat).toBeCloseTo(25.030056, 5);
    // 艋舺夜市、景美夜市：「49'92.6」「99'08.9」分秒超過 60，其實是小數
    expect(byName('艋舺夜市')[0]?.coords).toEqual({ lng: 121.49926, lat: 25.03747 });
    expect(byName('景美夜市')[0]?.coords).toEqual({ lng: 121.5417, lat: 24.99089 });
    // 兩種讀法都不在資料寫的區：沒有座標、有備註（改用地址）
    expect(byName('北投測試街攤販集中場')[0]?.coords).toBeNull();
    expect(out.notes).toContainEqual({
      dataset: '121594',
      name: '北投測試街攤販集中場',
      note: "座標（121°33'18.9, 25°01'48.2）兩種讀法都不在北投區，改用地址找位置",
    });
    expect(stallZoneCoords("121°33'18.9", "25°01'48.2", '北投區', TAIPEI)).toBeNull();
  });

  it('公館夜市：經緯度要同一種讀法（度分秒那組的經度 121.8965 跑到新北市外，用小數那組）', () => {
    expect(dmsOrDecimal("121°53'47.4").dms).toBeCloseTo(121.8965, 4);
    expect(byName('公館夜市')[0]?.coords).toEqual({ lng: 121.53474, lat: 25.01394 });
  });

  it('營業日：「每日」「六日」；只寫「日」的當每天並寫備註；行政區看不懂的不收', () => {
    expect(byName('景美夜市')[0]?.sessions[0]).toMatchObject({
      sessionType: '夜市',
      recurrence: '每天',
      note: '市府資料的營業日只寫「日」（本站當作每天），請向管理單位確認',
    });
    expect(byName('建國假日玉市')[0]?.sessions[0]).toMatchObject({ sessionType: '假日市集', recurrence: '每週六、日' });
    expect(out.skipped).toEqual([{ dataset: '121594', name: '不知道在哪攤販集中場', reason: '看不懂行政區「外星」' }]);
  });
});

describe('新北市：公有攤販集中場清冊（125838）＋公有市場及超市清冊（125863）', () => {
  const stalls = NTPC_STALL_ZONES.read(NTPC_STALL_RECORDS, rcNewTaipei);
  const markets = NTPC_MARKETS.read(NTPC_MARKET_RECORDS, rcNewTaipei);

  it('攤集場清冊的名稱欄找得到（全形減號的欄名）；區用區碼；管理單位的市話照 App 的格式', () => {
    expect(stalls.candidates.map((c) => [c.name, c.district, c.legal, c.kind, c.phone])).toEqual([
      ['汐止林森攤集區', '汐止區', '攤販集中區', '市集場地', '02-8646-2231'],
      ['汐止觀光攤集區', '汐止區', '攤販集中區', '夜市', '02-8646-2231'],
    ]);
  });

  it('超市不收；區名重複的地址修好；手機號碼不放（只放管理單位的市話）', () => {
    expect(markets.skipped).toEqual([{ dataset: '125863', name: '安康公有市場', reason: '清冊的類型是「超市」，不是攤販擺攤的市場' }]);
    const east = markets.candidates.find((c) => c.name === '東勢公有市場');
    expect(east?.address).toBe('新北市林口區麗園一街35號');
    expect(markets.candidates.find((c) => c.name === '林森攤販集中區')?.legal).toBe('攤販集中區');
    expect(markets.candidates.find((c) => c.name === '五股公有零售市場')?.phone).toBeNull();
    expect(officePhone('(02)29754991')).toBe('02-2975-4991');
    expect(officePhone('0912345678')).toBeNull();
  });

  it('合併：攤集區清冊、市場清冊、經濟部夜市清單是同一個地方的合成一個，夜市時段來自經濟部', () => {
    // 新北市實際用的經濟部讀法（排除名單：市場處列為列管夜市的興仁夜市不收；newtaipei.test.ts）
    const moeaDef = COUNTY_DATASETS['65000']?.find((d) => d.id === '95760') ?? moeaNightMarkets();
    const moea = moeaDef.read(exportXmlRecords(MOEA_XML), rcNewTaipei);
    expect(moea.candidates.map((c) => c.name)).toEqual(['觀光夜市']);
    expect(moea.skipped.map((s) => s.name)).toEqual(['興仁夜市']);
    const merged = mergeCandidates(
      [...stalls.candidates, ...markets.candidates, ...moea.candidates],
      COUNTY_DATASETS['65000']?.map((d) => d.id) ?? [],
      NEW_TAIPEI,
    );
    const tourist = merged.venues.find((v) => v.name === '汐止觀光攤集區');
    expect(tourist).toMatchObject({
      kind: '夜市',
      legal: '攤販集中區',
      datasets: ['125838', '125863', '95760'],
      sessionDataset: '95760',
      sessions: [{ sessionType: '夜市', recurrence: '每天（週一公休）', opensAt: '17:00', closesAt: '23:00', note: '' }],
    });
    expect(tourist?.aliases).toEqual(['觀光攤販集中區', '觀光夜市']);
    expect(merged.venues.find((v) => v.name === '汐止林森攤集區')?.aliases).toEqual(['林森攤販集中區']);
    expect(merged.venues.some((v) => v.name === '興仁夜市')).toBe(false);
    expect(merged.venues).toHaveLength(4);
  });
});

describe('臺北市的合併（市場處＞民有市場＞攤販集中場＞經濟部夜市清單只補資料）', () => {
  const candidates: Candidate[] = [
    ...TAIPEI_MARKETS.read(TCMA_RECORDS, rcTaipei).candidates,
    ...TAIPEI_STALL_ZONES.read(STALL_RECORDS, rcTaipei).candidates,
    ...(COUNTY_DATASETS['63000']?.[3]?.read(exportXmlRecords(MOEA_XML), rcTaipei).candidates ?? []),
  ];
  const merged = mergeCandidates(
    candidates,
    COUNTY_DATASETS['63000']?.map((d) => d.id) ?? [],
    TAIPEI,
  );
  const find = (name: string) => merged.venues.find((v) => v.name === name);

  it('臨江街的夜市與日市合成一個場地的兩個時段；經濟部的名稱變別名；合法性照公告設置的夜市', () => {
    expect(find('臨江街攤販集中場')).toMatchObject({
      kind: '夜市',
      legal: '攤販集中區',
      datasets: ['121594', '95760'],
      aliases: ['臨江街臨時攤販集中場'],
    });
    expect(find('臨江街攤販集中場')?.sessions.map((s) => `${s.sessionType} ${s.opensAt}`)).toEqual(['夜市 18:00', '早市 06:00']);
  });

  it('建國假日玉市兩列（兩個協會）合成一個，時段不重複', () => {
    expect(find('建國假日玉市')?.sessions).toHaveLength(1);
  });

  it('經濟部的名稱寫法不同的用對照表對上（寧夏路臨時攤販集中場＝寧夏夜市）；對不上的不新增、列出來', () => {
    expect(TAIPEI_NIGHT_MARKET_MATCH['寧夏路臨時攤販集中場']).toBe('寧夏夜市');
    expect(find('寧夏夜市')?.aliases).toEqual(['寧夏路臨時攤販集中場']);
    expect(merged.unmatched.map((c) => c.name)).toEqual(['南機場臨時攤販集中場']);
    expect(merged.venues.some((v) => v.name.includes('南機場'))).toBe(false);
    // 其他縣市的列不讀
    expect(candidates.some((c) => c.name === '興仁夜市')).toBe(false);
  });

  it('經濟部夜市對照表的名稱都對得到資料；對不到時列出來', () => {
    const moeaDef = COUNTY_DATASETS['63000']?.[3];
    expect(moeaDef).toBeDefined();
    if (!moeaDef) return;
    expect(staleOverrides(candidates, [moeaDef])).toEqual(['經濟部夜市名稱對照表的「延三臨時攤販集中場」對不到 95760 的任何一筆']);
  });
});

// ---------------------------------------------------------------------------
// 縣市名稱、區
// ---------------------------------------------------------------------------

describe('縣市與區', () => {
  it('地址開頭的區（台／臺、沒有路名也可以）', () => {
    expect(districtInAddress('臺北市大安區杭州南路二段33號', TAIPEI)).toBe('大安區');
    expect(districtInAddress('台北市中正區某處', TAIPEI)).toBe('中正區');
    expect(districtInAddress('新北市汐止國道三號舊庄高架橋下', NEW_TAIPEI)).toBeNull();
  });

  it('同一個縣市：全名、台／臺、省略「市」都算；「嘉義」「新竹」分不出市縣不算', () => {
    expect(sameCounty('臺北市', TAIPEI)).toBe(true);
    expect(sameCounty('台北市', TAIPEI)).toBe(true);
    expect(sameCounty('臺北', TAIPEI)).toBe(true);
    expect(sameCounty('新北市', TAIPEI)).toBe(false);
    expect(sameCounty('', TAIPEI)).toBe(false);
    expect(sameCounty('嘉義', countyContext('10020'))).toBe(false);
    expect(sameCounty('桃園', countyContext('68000'))).toBe(true);
  });

  it('區界：和資料庫同一份 seed，座標落在哪一區；區外 500 公尺內歸最近的區', () => {
    expect(TAIPEI_BOUNDARIES).toHaveLength(TAIPEI.districts.length);
    expect(NEW_TAIPEI_BOUNDARIES).toHaveLength(NEW_TAIPEI.districts.length);
    expect(districtAt(TAIPEI_BOUNDARIES, { lng: 121.52432, lat: 25.08872 })).toBe(codeOf('士林區'));
    expect(districtAt(TAIPEI_BOUNDARIES, { lng: 121.0, lat: 24.0 })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 門牌、分類、輸出
// ---------------------------------------------------------------------------

describe('門牌比對（臺北市門牌檔：TWD97、全形數字）', () => {
  const header = '省市縣市代碼,鄉鎮市區代碼,村里,鄰,街路段,地區,巷,弄,號,橫座標,縱座標';
  const rows = [
    '63000,63000110,福志里,011,雨農路,,,,１７號,303668.42236615025,2776705.095592313',
    '63000,63000010,三民里,002,三民路,,,,９１號,306847.96600313165,2772208.373611303',
  ];
  const format = doorplateFormat(TAIPEI, DOORPLATE_COLUMNS['63000'] ?? DOORPLATE_COLUMNS['65000']!);
  const scanOf = (lines: readonly string[], targets: ReturnType<typeof nationalDoorplateTargets>) => {
    const m = createDoorplateMatcher(targets, format);
    for (const l of [header, ...lines]) m.consume(l);
    return m.result();
  };

  it('區知道的照那一區找；區不知道的每一區都試，剛好一區對到才算', () => {
    const known = venue({ name: '三民測試', district: '松山區', addresses: ['臺北市松山區三民路91號'] });
    const unknown = venue({ name: '雨農測試', district: null, addresses: ['雨農路17號'] });
    const scan = scanOf(rows, nationalDoorplateTargets([known, unknown], TAIPEI));
    expect(scan.headerProblem).toBeNull();
    expect(locateNational(known, scan, TAIPEI)).toMatchObject({ method: 'doorplate_exact', district: '松山區' });
    expect(locateNational(known, scan, TAIPEI)?.lng).toBeCloseTo(121.56344, 4);
    expect(locateNational(unknown, scan, TAIPEI)).toMatchObject({ method: 'doorplate_exact', district: '士林區' });
    // 兩區都有「雨農路17號」：不猜
    const twice = scanOf(
      [...rows, '63000,63000120,某里,001,雨農路,,,,１７號,302000.0,2779000.0'],
      nationalDoorplateTargets([unknown], TAIPEI),
    );
    expect(locateNational(unknown, twice, TAIPEI)).toBeNull();
  });
});

describe('分類與輸出：一個來源一份 CSV，全部過得了 App 的匯入檢查', () => {
  const located = venue({
    id: 'N001',
    name: '臨江街攤販集中場',
    addresses: ['臺北市大安區臨江街40巷1號'],
    sessions: [{ sessionType: '夜市', recurrence: '每天', opensAt: '18:00', closesAt: '00:00', note: '' }],
    sessionDataset: '121594',
    sessionSource: TAIPEI_STALL_ZONES.source,
  });
  const estimated = venue({
    id: 'N002',
    name: '東門中繼市場',
    district: '大安區',
    addresses: ['臺北市大安區杭州南路二段33號'],
    legal: '公有市場',
    kind: '公有市場',
    dataset: 'tcma',
    source: { kind: 'official_site', title: '臺北市市場處「傳統市(商)場」：東門中繼市場', publisher: '臺北市市場處', url: TCMA_PAGE('1AE542645ED0222D') },
    sessions: [{ sessionType: '早市', recurrence: '每天（週一公休）', opensAt: '07:00', closesAt: '15:00', note: '' }],
    sessionDataset: 'tcma',
    sessionSource: { kind: 'official_site', title: '臺北市市場處「傳統市(商)場」：東門中繼市場', publisher: '臺北市市場處', url: TCMA_PAGE('1AE542645ED0222D') },
    datasets: ['tcma'],
  });
  const manual = venue({ id: 'N003', name: '找不到的地方', district: null, addresses: [] });
  const outcomes = classifyOutcomes(
    [located, estimated, manual],
    (v) =>
      v.id === 'N001' ? { lng: 121.55525, lat: 25.030056, method: 'doorplate_exact', address: v.addresses[0] ?? '', district: v.district } : null,
    (v) => (v.id === 'N002' ? { lng: 121.5213, lat: 25.0331, method: 'street', errorM: 200, basis: '測試', address: v.addresses[0] ?? '' } : null),
    TAIPEI_BOUNDARIES,
    TAIPEI,
  );

  it('門牌對到的是確切位置、估得出來的是估計位置、都沒有的要手動（列出原因）', () => {
    expect(outcomes.map((o) => [o.venue.id, o.group, o.serverDistrict, o.reason])).toEqual([
      ['N001', 'located', '大安區', null],
      ['N002', 'estimated', '中正區', null],
      ['N003', 'manual', null, '資料沒寫區，地址也對不到門牌'],
    ]);
  });

  it('資料集自己的座標只當估計位置（誤差 250 公尺）：市府寫的座標也會釘在隔壁街廓，對照底圖確認後才發佈', () => {
    const own = venue({ id: 'N004', name: '測試夜市', district: '大安區', coords: { lng: 121.55525, lat: 25.030056 }, addresses: ['臺北市大安區臨江街(基隆路2段至通化街)'] });
    const noScan = { exact: new Map(), base: new Map() };
    const streets: EstimateScan = { streets: new Map(), villages: new Map(), rows: 0, noVillageColumn: false, headerProblem: null };
    expect(locateNational(own, noScan, TAIPEI)).toBeNull();
    const estimate = estimateNational(own, streets, TAIPEI);
    expect(estimate).toEqual({
      lng: 121.55525,
      lat: 25.030056,
      method: 'dataset',
      errorM: DATASET_COORD_ERROR_M,
      basis: '資料集自己的座標',
      address: '臺北市大安區臨江街(基隆路2段至通化街)',
    });
    const [outcome] = classifyOutcomes([own], (v) => locateNational(v, noScan, TAIPEI), (v) => estimateNational(v, streets, TAIPEI), TAIPEI_BOUNDARIES, TAIPEI);
    expect(outcome).toMatchObject({ group: 'estimated', serverDistrict: '大安區' });
    const files = buildNationalFiles(outcome ? [outcome] : [], TAIPEI);
    expect(files.map((f) => f.folder)).toEqual([NATIONAL_FOLDERS.estimated]);
    expect(files[0]?.rows[1]?.slice(6, 9)).toEqual(['121.55525', '25.030056', '250']);
    expect(checkNationalFiles(files, TODAY)).toEqual([]);
    // 地址有確切門牌的還是用門牌（資料集座標不再優先）：找門牌時有座標的場地也要找
    expect(nationalDoorplateTargets([{ ...own, addresses: ['臺北市大安區臨江街40巷1號'] }], TAIPEI)).toHaveLength(1);
  });

  it('兩種估計都有時用誤差小的；一樣大用前面的；只有一種就用那一種', () => {
    const at = (errorM: number, basis: string): NationalEstimate => ({ lng: 121.5, lat: 25, method: 'toilet', errorM, basis, address: '' });
    const doorplate = at(200, '門牌');
    expect(closerEstimate(doorplate, at(150, '公廁'))?.basis).toBe('公廁');
    expect(closerEstimate(doorplate, at(200, '公廁'))?.basis).toBe('門牌');
    expect(closerEstimate(doorplate, at(500, '公廁'))?.basis).toBe('門牌');
    expect([closerEstimate(null, doorplate), closerEstimate(doorplate, null), closerEstimate(null, null)]).toEqual([doorplate, doorplate, null]);
  });

  it('時段 CSV 的行政區寫「縣市＋伺服器判的區」；全部過 App 的匯入檢查', () => {
    const files = buildNationalFiles(outcomes, TAIPEI);
    expect(files.map((f) => `${f.folder}/${f.fileName}`)).toEqual([
      '1 場地/臺北市攤販集中場.csv',
      '2 營業時段/臺北市攤販集中場.csv',
      '3 估計位置的場地/臺北市市場處「傳統市(商)場」：東門中繼市場.csv',
      '4 估計位置場地的營業時段/臺北市市場處「傳統市(商)場」：東門中繼市場.csv',
    ]);
    expect(files[0]?.rows[1]?.slice(6, 8)).toEqual(['121.55525', '25.030056']);
    expect(files[3]?.rows[1]?.[2]).toBe('臺北市中正區');
    expect(checkNationalFiles(files, TODAY)).toEqual([]);
  });

  it('同一個標題卻是不同的來源：讀法寫錯，停下來', () => {
    const wrong = outcomes.map((o) =>
      o.venue.id === 'N002' ? { ...o, venue: { ...o.venue, source: { ...TAIPEI_STALL_ZONES.source, url: 'https://data.gov.tw/dataset/1' } } } : o,
    );
    const both = [...wrong, { ...wrong[1]!, group: 'located' as const, located: { lng: 121.55, lat: 25.03, method: 'doorplate_exact' as const, address: '', district: '大安區' } }];
    expect(() => buildNationalFiles(both, TAIPEI)).toThrow('兩個不同的資料來源用了同一個標題');
  });

  it('App 匯入檢查不過的列、放錯資料夾的估計位置會被抓出來', () => {
    const bad: NationalFile[] = [
      {
        folder: NATIONAL_FOLDERS.locatedSessions,
        fileName: 'x.csv',
        source: TAIPEI_STALL_ZONES.source,
        rows: [[...SESSION_CSV_HEADER], ['', '某場地', '臺北市大安區', '夜市', '每月1日', '18:00', '00:00', '']],
      },
      {
        folder: NATIONAL_FOLDERS.located,
        fileName: 'y.csv',
        source: TAIPEI_STALL_ZONES.source,
        rows: [
          ['名稱', '類型', '合法性', '地址', '管理或主辦單位', '電話', '估計經度', '估計緯度', '估計誤差（公尺）', '別名', '官方網站', '社群專頁'],
          ['某場地', '夜市', '攤販集中區', '臺北市大安區臨江街', '', '', '121.555250', '25.030056', '100', '', '', ''],
        ],
      },
      {
        folder: NATIONAL_FOLDERS.located,
        fileName: 'z.csv',
        source: TAIPEI_STALL_ZONES.source,
        rows: [
          ['名稱', '類型', '合法性', '地址', '管理或主辦單位', '電話', '經度', '緯度', '別名', '官方網站', '社群專頁'],
          ['粗座標', '夜市', '攤販集中區', '臺北市大安區臨江街', '', '', '121.55', '25.03', '', '', ''],
        ],
      },
    ];
    const problems = checkNationalFiles(bad, TODAY);
    expect(problems.some((p) => p.startsWith('2 營業時段/x.csv 第 2 列「某場地（夜市）」：「每月幾號」'))).toBe(true);
    expect(problems).toContain('2 營業時段/x.csv：1 列只有 0 列能匯入');
    expect(problems).toContain('1 場地/y.csv：估計位置 1 列，應該是 0 列');
    expect(problems).toContain('1 場地/z.csv：1 列座標不夠精確（粗座標）');
  });

  it('伺服器會當成重複的：同一區同名、同名又太近（估計位置 3 公里內）', () => {
    const at = (id: string, name: string, district: string, lng: number, lat: number, group: 'located' | 'estimated' = 'located'): NationalOutcome => ({
      venue: venue({ id, name }),
      group,
      located: group === 'located' ? { lng, lat, method: 'doorplate_exact', address: '', district } : null,
      estimate: group === 'estimated' ? { lng, lat, method: 'street', errorM: 300, basis: '', address: '' } : null,
      serverDistrict: district,
      reason: null,
    });
    expect(duplicateProblems([at('N1', '第一公有市場', '新莊區', 121.45, 25.03), at('N2', '第一公有市場', '瑞芳區', 121.81, 25.11)])).toEqual([]);
    expect(duplicateProblems([at('N1', '甲市場', '大安區', 121.55, 25.03), at('N2', '甲市場', '大安區', 121.56, 25.02)])).toEqual([
      '「甲市場」在大安區有兩個（N1、N2），伺服器只會收第一個',
    ]);
    expect(duplicateProblems([at('N1', '乙市場', '大安區', 121.55, 25.03), at('N2', '乙市場', '信義區', 121.5509, 25.03)])).toHaveLength(1);
    expect(duplicateProblems([at('N1', '丙市場', '大安區', 121.55, 25.03), at('N2', '丙市場', '信義區', 121.57, 25.03, 'estimated')])).toHaveLength(1);
  });

  it('審核紀錄：數字、要手動的原因；表格裡的 | 與換行不會弄壞表格', () => {
    const report = reviewMarkdown({
      ctx: TAIPEI,
      today: TODAY,
      reads: [{ id: '121594', title: '臺北市攤販集中場', encoding: 'Big5', records: 3, candidates: 2, skipped: 1 }],
      merged: { venues: outcomes.map((o) => o.venue), unmatched: [] },
      outcomes,
      files: buildNationalFiles(outcomes, TAIPEI),
      skipped: [{ dataset: '121594', name: 'A|B', reason: '第一行\n第二行' }],
      notes: [],
      doorplate: { rows: 1000, skipped: 2, noVillageColumn: false, lostChars: 0 },
      toilets: null,
    });
    expect(report.summary).toContain('合併後 3 個場地：確切位置 1、估計位置 1、要手動 1');
    expect(report.markdown).toContain('- 門牌檔讀了 1,000 列（略過 2 列）\n');
    expect(report.markdown).toContain('| N003 | 找不到的地方 | － | － | 資料沒寫區，地址也對不到門牌 | 121594 |');
    expect(report.markdown).toContain('| 121594 | A／B | 第一行 第二行 |');
  });

  it('審核紀錄：門牌檔把罕用字寫成「?」要寫出行數，不默默少對到', () => {
    const report = reviewMarkdown({
      ctx: TAIPEI,
      today: TODAY,
      reads: [],
      merged: { venues: outcomes.map((o) => o.venue), unmatched: [] },
      outcomes,
      files: buildNationalFiles(outcomes, TAIPEI),
      skipped: [],
      notes: [],
      doorplate: { rows: 93671, skipped: 10, noVillageColumn: false, lostChars: 2523 },
      toilets: null,
    });
    expect(report.markdown).toContain(
      '- 門牌檔讀了 93,671 列（略過 10 列）；2,523 行有罕用字被寫成「?」，那些路與村里的門牌對不到',
    );
  });
});
