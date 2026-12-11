/**
 * 嘉義市：建設處網站的「各公告設攤路段」與湖美夜市（攤販集中場）核准設置的讀法（chiayi.ts CHIAYI_CITY_ZONES）
 * 離線測試。公有零售市場（52299）與經濟部夜市清單（95760）的讀法在 cities.test.ts。
 *
 * 頁面欄位（name、range、hours、stalls、manager、basis、updated、title、url）是 2026-12-11 從建設處網站抄下來的原文；
 * 「測試設攤區段」「外站頁面」那幾列是測試用的假資料。
 */
import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { checkLocations } from '../../bundle/bundle';
import { CHIAYI_CITY_ZONES, CHIAYI_ZONE_FIX, CHIAYI_ZONE_SKIP, CHIAYI_ZONES_URL } from '../chiayi';
import { COUNTY_DATASETS } from '../counties';
import { exportXmlRecords, staleOverrides } from '../datasets';
import {
  NATIONAL_FOLDERS,
  buildNationalFiles,
  checkNationalFiles,
  classifyOutcomes,
  countyContext,
  mergeCandidates,
  outputAddress,
  parseDistrictBoundaries,
} from '../national';
import { type NationalPin, estimateWithPins, isPinned, matchPins, pinLocations } from '../pins';

const TODAY = '2026-12-11';
const CHIAYI = countyContext('10020');
const SEED = readFileSync(join(__dirname, '../../../../supabase/seed/01_admin_areas.sql'), 'utf8');
const BOUNDARIES = parseDistrictBoundaries(SEED, '10020');
const rc = { ctx: CHIAYI, boundaries: BOUNDARIES };

const HUMEI_URL = 'https://economic.chiayi.gov.tw/News_Content.aspx?n=4&sms=9000&s=802311';
const BASIS = '於89年9月4日依台灣省攤販管理規則公告目前6處暫准開放設攤路段';
const road = (name: string, range: string, hours = '', stalls = '', manager = ''): Record<string, string> => ({
  name,
  range,
  hours,
  stalls,
  manager,
  basis: BASIS,
  updated: '2026-12-07',
  title: '各公告設攤路段',
  url: CHIAYI_ZONES_URL,
});

/** 建設處網站兩個頁面整理出來的 JSON（頁面原文） */
const RECORDS: Record<string, string>[] = [
  {
    name: '嘉義市湖美商展嘉義夜市攤販集中場',
    range: '本市湖美八路、湖美七路、健康二路及健康三路等街墎內，有兩處基地，基地面積約6,235平方公尺',
    hours: '每週三、五、六，下午4點至凌晨2點',
    stalls: '可設200攤位',
    manager: '本府核准設置後，業者需遵守相關法令規定營運管理',
    basis: '嘉義市政府於12/26核准設置申請案，為嘉義市首座申請核准民營攤販集中場；市府核准該攤販集中場期限為4年，許可期限屆滿前3個月，業者可再行申請許可',
    updated: '2023-12-28',
    title: '「嘉義市湖美商展嘉義夜市攤販集中場」核准設置',
    url: HUMEI_URL,
  },
  road(
    '共和路設攤區段',
    '共和路段：自民族路口起至公明路口止。文昌街段：自民族路口起至公明路口止。忠孝路段：自延平街口起至公明路口止（東公有零售市場邊除外）。中正路段：自忠孝路口起至文昌街口止。光彩街段：自忠孝路口起至文昌街口止。蘭井街段：自忠孝路口起至文昌街口止。延平街段：自共和路口起至文昌街口止。',
    '營業時段約自早上7時至13時',
    '現有設攤數約435攤',
    '目前由共和攤販協會協助管理工作',
  ),
  road(
    '永和街設攤區段',
    '永和街段：自垂楊路口起至民族路口止。康樂街段：自廣寧街口起至新民路口止。廣寧街段：自垂楊路口起至康樂街口止。',
    '營業時段自早上7時至13時',
    '現有設攤數約145攤',
    '於96年正式成立永和街設攤區段自治會，落實自主管理工作',
  ),
  road(
    '文化路設攤區段',
    '自中正路口退縮十公尺處起至垂楊路口退縮十公尺處止。',
    '營業時段自下午5時起至翌日上午6時止',
    '目前區段內設攤數（含商店家）約120攤',
    '文化路暨蘭井街設攤路段自治會於96年正式成立，以落實自主管理工作',
  ),
  road('南田路設攤區段', '自宣信街口退縮十公尺處起至興業東路口退縮十公尺處止。', '營業時段約自早上6時至12時', '現有設攤數約48攤'),
  road('蘭井街設攤區段', '自文化路口退縮十公尺處起至興中街口退縮十公尺處止。'),
  road('向榮街設攤區段', '五顯帝廟旁。'),
];

/** 經濟部夜市清單（95760）嘉義市的那一列（原文） */
const MOEA_XML = `<?xml version="1.0" encoding="utf-8"?>
<rows>
<row><Col1 name='序號'>38</Col1><Col2 name='縣市'>嘉義市</Col2><Col3 name='鄉鎮市區'></Col3><Col4 name='夜市名稱'>文化路設攤區路段</Col4><Col5 name='地址'>自中正路口退縮十公尺處起至垂楊路口退縮十公尺處止。各路口紅線區除外</Col5><Col6 name='營業時間'>自下午5時起至翌日上午6時止</Col6></row>
</rows>
`;

const zones = CHIAYI_CITY_ZONES.read(RECORDS, rc);
const byName = (name: string) => zones.candidates.find((c) => c.name === name);
const notesOf = (name: string) => zones.notes.filter((n) => n.name === name).map((n) => n.note);

describe('嘉義市政府建設處：公告設攤路段與湖美夜市', () => {
  it('收 4 處（湖美夜市、共和路、永和街、南田路）；文化路、蘭井街、向榮街寫原因不收', () => {
    expect(zones.candidates.map((c) => [c.name, c.district, c.legal, c.kind])).toEqual([
      ['湖美夜市', '西區', '合法夜市', '夜市'],
      ['共和路設攤區段', '東區', '攤販集中區', '市集場地'],
      ['永和街設攤區段', '西區', '攤販集中區', '市集場地'],
      ['南田路設攤區段', '東區', '攤販集中區', '市集場地'],
    ]);
    expect(zones.skipped.map((s) => [s.name, s.reason])).toEqual([
      ['文化路設攤區段', expect.stringContaining('App 已經有：文化路夜市')],
      ['蘭井街設攤區段', expect.stringContaining('沒寫攤數、營業時間')],
      ['向榮街設攤區段', expect.stringContaining('五顯帝廟旁')],
    ]);
  });

  it('湖美夜市：頁面上的名稱當別名；地址的「湖美七路」照門牌與底圖寫成湖美七街；出處是核准設置那一則消息', () => {
    expect(byName('湖美夜市')).toMatchObject({
      aliases: ['嘉義市湖美商展嘉義夜市攤販集中場'],
      address: '湖美八路、湖美七街、健康二路、健康三路之間',
      coords: null,
      source: {
        kind: 'official_site',
        title: '嘉義市政府建設處：「嘉義市湖美商展嘉義夜市攤販集中場」核准設置',
        publisher: '嘉義市政府建設處',
        url: HUMEI_URL,
      },
    });
  });

  it('湖美夜市不寫營業時段（2023 年核准時的營業日之後改過、市府沒有新公告）：原因與頁面的營業時間記在審核紀錄', () => {
    expect(byName('湖美夜市')?.sessions).toEqual([]);
    expect(notesOf('湖美夜市')).toEqual([
      expect.stringMatching(/^市府頁的營業時間「每週三、五、六，下午4點至凌晨2點」沒有寫成營業時段：這是 2023 年核准設置時寫的營業時間/),
      expect.stringContaining('市府頁面：可設200攤位'),
    ]);
  });

  it('設攤區段：地址把每一段整理成「路名(起點至終點)」；出處是「各公告設攤路段」那一頁', () => {
    expect(byName('共和路設攤區段')?.address).toBe(
      '共和路(民族路至公明路)、文昌街(民族路至公明路)、忠孝路(延平街至公明路)、中正路(忠孝路至文昌街)、' +
        '光彩街(忠孝路至文昌街)、蘭井街(忠孝路至文昌街)、延平街(共和路至文昌街)',
    );
    expect(byName('永和街設攤區段')?.address).toBe('永和街(垂楊路至民族路)、康樂街(廣寧街至新民路)、廣寧街(垂楊路至康樂街)');
    expect(byName('南田路設攤區段')?.address).toBe('南田路(宣信街至興業東路)');
    for (const name of ['共和路設攤區段', '永和街設攤區段', '南田路設攤區段']) {
      expect(byName(name)?.aliases).toEqual([]);
      expect(byName(name)?.source).toEqual({
        kind: 'official_site',
        title: '嘉義市政府建設處：各公告設攤路段',
        publisher: '嘉義市政府建設處',
        url: CHIAYI_ZONES_URL,
      });
    }
  });

  it('營業時段：沒寫營業日當作每天（備註寫明）；頁面寫「約」的加註是大約時間；收市在下午 3 點前是早市', () => {
    const sessionsOf = (name: string) =>
      byName(name)?.sessions.map((s) => [s.sessionType, s.recurrence, s.opensAt, s.closesAt, s.note]);
    const noDays = '市府資料只寫營業時間、沒寫營業日（本站當作每天），請向管理單位確認';
    expect(sessionsOf('共和路設攤區段')).toEqual([['早市', '每天', '07:00', '13:00', `${noDays}；市府資料寫的是大約時間`]]);
    expect(sessionsOf('永和街設攤區段')).toEqual([['早市', '每天', '07:00', '13:00', noDays]]);
    expect(sessionsOf('南田路設攤區段')).toEqual([['早市', '每天', '06:00', '12:00', `${noDays}；市府資料寫的是大約時間`]]);
  });

  it('攤數、管理單位、公告依據、頁面日期只記在審核紀錄（App 沒有對應欄位）', () => {
    expect(notesOf('共和路設攤區段')).toEqual([
      `市府頁面：現有設攤數約435攤；目前由共和攤販協會協助管理工作；${BASIS}；頁面日期 2026-12-07（App 沒有對應欄位，只記在這裡）`,
    ]);
    expect(notesOf('南田路設攤區段')).toEqual([
      `市府頁面：現有設攤數約48攤；${BASIS}；頁面日期 2026-12-07（App 沒有對應欄位，只記在這裡）`,
    ]);
  });

  it('不在對照表的、網址不是建設處網站的、沒有頁面標題的：寫原因不收', () => {
    const odd = CHIAYI_CITY_ZONES.read(
      [
        road('測試設攤區段', '自某路口起至某路口止。', '營業時段自早上7時至13時'),
        { ...road('永和街設攤區段', ''), url: 'http://economic.chiayi.gov.tw/cp.aspx?n=1056' },
        { ...road('南田路設攤區段', ''), url: 'https://example.com/cp.aspx?n=1056' },
        { ...road('共和路設攤區段', ''), title: '' },
        { ...road('', '空白名稱的列直接跳過') },
      ],
      rc,
    );
    expect(odd.candidates).toEqual([]);
    expect(odd.skipped.map((s) => [s.name, s.reason])).toEqual([
      ['測試設攤區段', expect.stringContaining('不在對照表')],
      ['永和街設攤區段', expect.stringContaining('不是嘉義市政府建設處網站的頁面')],
      ['南田路設攤區段', expect.stringContaining('不是嘉義市政府建設處網站的頁面')],
      ['共和路設攤區段', expect.stringContaining('沒有頁面標題')],
    ]);
  });

  it('對照表：都對得到；頁面改了寫法（湖美夜市那一則不見、向榮街不見）就列出來（轉檔會停）', () => {
    const rows = [...zones.candidates, ...zones.skipped];
    expect(staleOverrides(rows, [CHIAYI_CITY_ZONES])).toEqual([]);
    const missing = CHIAYI_CITY_ZONES.read(
      RECORDS.filter((r) => !['嘉義市湖美商展嘉義夜市攤販集中場', '向榮街設攤區段'].includes(r.name ?? '')),
      rc,
    );
    expect(staleOverrides([...missing.candidates, ...missing.skipped], [CHIAYI_CITY_ZONES])).toEqual([
      '設攤路段對照表（CHIAYI_ZONE_FIX、CHIAYI_ZONE_SKIP）的「湖美夜市」對不到 chiayi-zones 的任何一筆',
      '設攤路段對照表（CHIAYI_ZONE_FIX、CHIAYI_ZONE_SKIP）的「向榮街設攤區段」對不到 chiayi-zones 的任何一筆',
    ]);
    expect(Object.keys(CHIAYI_ZONE_FIX)).toHaveLength(4);
    expect(Object.keys(CHIAYI_ZONE_SKIP)).toHaveLength(3);
  });
});

describe('嘉義市的合併（公有零售市場＞建設處的設攤路段與攤販集中場＞經濟部夜市清單）', () => {
  const order = COUNTY_DATASETS['10020']?.map((d) => d.id) ?? [];
  const moea = COUNTY_DATASETS['10020']?.find((d) => d.id === '95760')?.read(exportXmlRecords(MOEA_XML), rc);

  it('順序：52299、chiayi-zones、95760', () => {
    expect(order).toEqual(['52299', 'chiayi-zones', '95760']);
  });

  it('文化路只有經濟部那一個（建設處頁的文化路設攤區段不收，不會多出一個）', () => {
    const { venues } = mergeCandidates([...zones.candidates, ...(moea?.candidates ?? [])], order, CHIAYI);
    expect(venues.map((v) => v.name)).toEqual(['湖美夜市', '共和路設攤區段', '永和街設攤區段', '南田路設攤區段', '文化路夜市']);
    // 輸出的地址補上縣市與區（7 段路的共和路最長），要在 App 的 200 字以內
    for (const v of venues) {
      const address = outputAddress(v, null, CHIAYI);
      expect(address.startsWith(`嘉義市${v.district ?? ''}`)).toBe(true);
      expect(address.length).toBeLessThanOrEqual(200);
    }
  });
});

describe('嘉義市 4 處新場地：標定位置、只輸出標定的、過 App 的匯入檢查', () => {
  const order = COUNTY_DATASETS['10020']?.map((d) => d.id) ?? [];
  const moea = COUNTY_DATASETS['10020']?.find((d) => d.id === '95760')?.read(exportXmlRecords(MOEA_XML), rc);
  const { venues } = mergeCandidates([...zones.candidates, ...(moea?.candidates ?? [])], order, CHIAYI);
  // 2026-12-11 的標定（docs/DATA_SOURCES.md「嘉義市政府建設處的設攤路段與湖美夜市」）：湖美是底圖上的街廓中間，
  // 設攤區段是範圍內門牌的中間點（誤差＝最遠的門牌）
  const pins: NationalPin[] = [
    { name: '湖美夜市', district: '西區', lng: 120.438834, lat: 23.447361, error_m: 60, basis: '測試：底圖上四條路圍成的街廓中間' },
    { name: '共和路設攤區段', district: '東區', lng: 120.455456, lat: 23.478552, error_m: 264, basis: '測試：設攤範圍門牌的中間' },
    { name: '永和街設攤區段', district: '西區', lng: 120.440435, lat: 23.474157, error_m: 135, basis: '測試：設攤範圍門牌的中間' },
    { name: '南田路設攤區段', district: '東區', lng: 120.456973, lat: 23.471074, error_m: 151, basis: '測試：設攤範圍門牌的中間' },
  ];
  const { byVenue, problems } = matchPins(pins, venues);
  const outcomes = classifyOutcomes(venues, () => null, estimateWithPins(() => null, byVenue, BOUNDARIES), BOUNDARIES, CHIAYI, {
    doorplate: true,
    toilets: false,
  });

  it('標定點都對到場地、落在寫的區；App 已有的文化路夜市沒有標定點，不輸出', () => {
    expect(problems).toEqual([]);
    expect(outcomes.filter(isPinned).map((o) => [o.venue.name, o.serverDistrict])).toEqual([
      ['湖美夜市', '西區'],
      ['共和路設攤區段', '東區'],
      ['永和街設攤區段', '西區'],
      ['南田路設攤區段', '東區'],
    ]);
  });

  it('一頁一份 CSV（來源是那一頁）；長的設攤範圍地址、時段都過 App 的匯入檢查', () => {
    const files = buildNationalFiles(outcomes.filter(isPinned), CHIAYI);
    expect(files.map((f) => `${f.folder}/${f.fileName}`)).toEqual([
      `${NATIONAL_FOLDERS.estimated}/嘉義市政府建設處：「嘉義市湖美商展嘉義夜市攤販集中場」核准設置.csv`,
      `${NATIONAL_FOLDERS.estimated}/嘉義市政府建設處：各公告設攤路段.csv`,
      `${NATIONAL_FOLDERS.estimatedSessions}/嘉義市政府建設處：各公告設攤路段.csv`,
    ]);
    expect(checkNationalFiles(files, TODAY)).toEqual([]);
  });

  it('位置確認檔：伺服器會判的區代碼；過寫入包的位置確認檢查', () => {
    const locations = pinLocations(outcomes, CHIAYI);
    expect(locations.map((l) => [l.name, l.district_code])).toEqual([
      ['湖美夜市', '10020020'],
      ['共和路設攤區段', '10020010'],
      ['永和街設攤區段', '10020020'],
      ['南田路設攤區段', '10020010'],
    ]);
    expect(checkLocations(JSON.parse(JSON.stringify(locations)))).toEqual([]);
  });
});
