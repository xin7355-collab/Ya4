/**
 * 底圖標定點（pins.ts；VL_NAT_PINS）：標定檔的讀法與每一種錯誤、標定點對到場地、資料估的點落在區界外才用標定點、
 * 分類之後的檢查、只輸出標定的場地、位置確認檔過寫入包的檢查、審核紀錄。
 * 九曲堂市場的點是 2026-12-10 對照國土測繪中心臺灣通用電子地圖讀的（購物車圖示「九曲堂市場」）；中都市場的點是測試用的值
 * （在三民區裡，不是市場的實際位置）；其他名稱、地址是測試用的假資料（標明）。
 */
import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { checkLocations } from '../../bundle/bundle';
import { MOEA_MARKETS_SOURCE } from '../moea';
import {
  type NationalEstimate,
  type NationalLocated,
  type NationalVenue,
  NATIONAL_FOLDERS,
  buildNationalFiles,
  checkNationalFiles,
  classifyOutcomes,
  countyContext,
  parseDistrictBoundaries,
} from '../national';
import {
  type NationalPin,
  PIN_KEYS,
  PIN_LIMITS,
  estimateWithPins,
  isPinned,
  locateWithPins,
  matchPins,
  parsePins,
  pinEstimate,
  pinLocations,
  pinOutcomeProblems,
  pinReplacements,
} from '../pins';
import { reviewMarkdown } from '../report';

const TODAY = '2026-12-10';
const SEED = readFileSync(join(__dirname, '../../../../supabase/seed/01_admin_areas.sql'), 'utf8');
const KAOHSIUNG = countyContext('64000');
const KEELUNG = countyContext('10017');
const KAOHSIUNG_BOUNDARIES = parseDistrictBoundaries(SEED, '64000');
const KEELUNG_BOUNDARIES = parseDistrictBoundaries(SEED, '10017');
const NIGHT_SOURCE = { kind: 'gov_open_data', title: '夜市資料（2018 年）', publisher: '經濟部商業發展署', url: 'https://data.gov.tw/dataset/95760' } as const;

const JIUQUTANG: NationalPin = {
  name: '九曲堂市場',
  district: '大樹區',
  lng: 120.419415,
  lat: 22.658403,
  error_m: 30,
  basis: '國土測繪中心臺灣通用電子地圖標示「九曲堂市場」',
};
const ZHONGDU: NationalPin = {
  name: '中都市場',
  district: '三民區',
  lng: 120.2965,
  lat: 22.6456,
  error_m: 120,
  basis: '依地址的路段標定（測試用的依據）',
};

const pin = (over: Partial<Record<keyof NationalPin, unknown>> = {}) => ({ ...JIUQUTANG, ...over });
const parse = (items: unknown, ctx = KAOHSIUNG) => parsePins(JSON.stringify(items), ctx);

function venue(over: Partial<NationalVenue> & Pick<NationalVenue, 'name'>): NationalVenue {
  return {
    id: 'N001',
    aliases: [],
    district: null,
    addresses: [],
    legal: '公有市場',
    kind: '公有市場',
    sessions: [],
    coords: null,
    phone: null,
    dataset: '59855',
    source: MOEA_MARKETS_SOURCE,
    sessionDataset: null,
    sessionSource: null,
    datasets: ['59855'],
    ...over,
  };
}

describe('標定檔的讀法（parsePins）', () => {
  it('合格的標定檔原樣讀出（經緯度 4–6 位小數都可以）', () => {
    expect(parse([JIUQUTANG, ZHONGDU])).toEqual({ pins: [JIUQUTANG, ZHONGDU], problems: [] });
    expect(PIN_KEYS).toEqual(['name', 'district', 'lng', 'lat', 'error_m', 'basis']);
  });

  it('整份不對：不是 JSON、不是陣列、空的、超過上限，只回一個問題', () => {
    expect(parsePins('[{"name":', KAOHSIUNG)).toEqual({ pins: [], problems: ['標定檔不是 JSON（存檔時被改壞了？）'] });
    const whole = [`標定檔要是 1–${PIN_LIMITS.count} 個點的 JSON 陣列`];
    expect(parse({ pins: [JIUQUTANG] }).problems).toEqual(whole);
    expect(parse([]).problems).toEqual(whole);
    expect(parse(Array.from({ length: PIN_LIMITS.count + 1 }, () => JIUQUTANG)).problems).toEqual(whole);
  });

  it('欄位要剛好六個（可以多一欄 replaces）：多別的欄、少一欄、不是物件都不行', () => {
    const keys = '的欄位要剛好是 name、district、lng、lat、error_m、basis（可以多一欄 replaces）';
    expect(parse([{ ...JIUQUTANG, note: '多的' }]).problems).toEqual([`第 1 個點${keys}`]);
    const { basis: _drop, ...missing } = JIUQUTANG;
    expect(parse([JIUQUTANG, missing]).problems).toEqual([`第 2 個點${keys}`]);
    expect(parse([null, 'x', [JIUQUTANG]]).problems).toEqual([1, 2, 3].map((i) => `第 ${i} 個點${keys}`));
  });

  it('每一欄的錯誤各自列出（第幾個點、名稱、哪一欄），有問題就一個點都不回', () => {
    const at = '第 1 個點（九曲堂市場）';
    const one = (over: Partial<Record<keyof NationalPin, unknown>>) => parse([pin(over)]);
    expect(one({ name: ' 九曲堂市場' }).problems).toEqual(['第 1 個點（ 九曲堂市場）的 name 要是 1–100 個字的場地名稱（前後不能有空白）']);
    expect(one({ name: '' }).problems).toEqual(['第 1 個點的 name 要是 1–100 個字的場地名稱（前後不能有空白）']);
    expect(one({ name: 5 }).problems).toEqual(['第 1 個點的 name 要是 1–100 個字的場地名稱（前後不能有空白）']);
    expect(one({ name: '市'.repeat(PIN_LIMITS.name + 1) }).problems).toHaveLength(1);
    // 別的縣市的區（信義區是基隆的）
    expect(one({ district: '信義區' }).problems).toEqual([`${at}的 district「信義區」不是高雄市的區`]);
    expect(one({ district: '大樹' }).problems).toEqual([`${at}的 district「大樹」不是高雄市的區`]);
    // 經緯度寫反、寫成字串
    const outside = `${at}的經緯度不在臺灣（經度 118–122.5、緯度 21.5–26.5）`;
    expect(one({ lng: 22.658403, lat: 120.419415 }).problems).toEqual([outside]);
    expect(one({ lng: '120.419415' }).problems).toEqual([outside]);
    // 小數太少（不夠準）、太多（伺服器只存 6 位）、科學記號
    const decimals = `${at}的經緯度小數要 4–6 位`;
    expect(one({ lng: 120.412 }).problems).toEqual([decimals]);
    expect(one({ lat: 22.6584033 }).problems).toEqual([decimals]);
    expect(one({ lng: 120 }).problems).toEqual([decimals]);
    // 在臺灣、但不在寫的那一區（茄萣的點寫成大樹區：經緯度抄錯或區寫錯）
    expect(one({ lng: 120.1912, lat: 22.9012 }).problems).toEqual([`${at}的經緯度不在大樹區的範圍裡（經緯度抄錯？區寫錯？）`]);
    for (const errorM of [5, 30.5, 600, '30', null]) {
      expect(one({ error_m: errorM }).problems).toEqual([`${at}的 error_m 要是 10–500 的整數（公尺）`]);
    }
    for (const basis of ['', ' 依據', '依據\n第二行', 'x'.repeat(PIN_LIMITS.basis + 1), 3]) {
      expect(one({ basis }).problems).toEqual([`${at}的 basis 要寫位置依據（1–200 個字、一行、前後不能有空白）`]);
    }
    // 邊界值可以
    expect(one({ error_m: PIN_LIMITS.errorMin }).problems).toEqual([]);
    expect(one({ error_m: PIN_LIMITS.errorMax }).problems).toEqual([]);
    expect(one({ basis: '依'.repeat(PIN_LIMITS.basis) }).problems).toEqual([]);
    // 一個點兩個錯、兩個點各一個錯：全部列出，pins 是空的
    const many = parse([pin({ error_m: 0, basis: '' }), ZHONGDU, pin({ name: '測試市場', lng: 1 })]);
    expect(many.pins).toEqual([]);
    expect(many.problems).toHaveLength(3);
  });

  it('replaces（為什麼取代資料的位置）可以多寫；要一行、1–200 個字、前後沒有空白', () => {
    expect(parse([pin({ replaces: '營業範圍是一段路，門牌只對到範圍一端' })])).toEqual({
      pins: [{ ...JIUQUTANG, replaces: '營業範圍是一段路，門牌只對到範圍一端' }],
      problems: [],
    });
    const bad = '的 replaces 要寫為什麼不用資料的位置（1–200 個字、一行、前後不能有空白）';
    expect(
      parse([
        pin({ replaces: '' }),
        pin({ name: '測試乙', replaces: ' 前面有空白' }),
        pin({ name: '測試丙', replaces: '兩\n行' }),
        pin({ name: '測試丁', replaces: '字'.repeat(201) }),
        pin({ name: '測試戊', replaces: 1 }),
        pin({ name: '測試己', replaces: '字'.repeat(200) }),
      ]).problems,
    ).toEqual(['九曲堂市場', '測試乙', '測試丙', '測試丁', '測試戊'].map((n, i) => `第 ${i + 1} 個點（${n}）${bad}`));
  });

  it('同一個場地（同名同區）只能標一個點；同名不同區可以（兩個場地）', () => {
    expect(parse([JIUQUTANG, pin({ lng: 120.4124 })]).problems).toEqual(['第 2 個點（九曲堂市場）重複了（同一個場地只能標一個點）']);
    // 「臺」「台」算同一個名稱（和對到場地的比法一樣）
    const tai = { ...ZHONGDU, name: '臺貿市場' };
    expect(parse([tai, { ...tai, name: '台貿市場' }]).problems).toEqual(['第 2 個點（台貿市場）重複了（同一個場地只能標一個點）']);
    expect(parse([JIUQUTANG, { ...ZHONGDU, name: '九曲堂市場' }]).problems).toEqual([]);
  });
});

describe('標定點對到場地（matchPins）', () => {
  // 測試用：N050 臺貿市場、N099 沒寫區的九曲堂市場是假的
  const kaohsiungVenues = [
    venue({ id: 'N027', name: '九曲堂市場', district: '大樹區', addresses: ['高雄市大樹區久堂村中興街市場巷21號'] }),
    venue({ id: 'N040', name: '中都市場', district: '三民區' }),
    venue({ id: 'N050', name: '臺貿市場', district: '三民區' }),
  ];

  it('名稱（「台」「臺」算同一個字）和區都要相同；每個點剛好一個場地', () => {
    const { byVenue, problems } = matchPins([JIUQUTANG, ZHONGDU, { ...ZHONGDU, name: '台貿市場' }], kaohsiungVenues);
    expect(problems).toEqual([]);
    expect([...byVenue.keys()]).toEqual(['N027', 'N040', 'N050']);
    expect(byVenue.get('N050')?.name).toBe('台貿市場');
  });

  it('名稱打錯、區寫錯：對不到，列出來（不默默少寫入一個場地）', () => {
    const { byVenue, problems } = matchPins([{ ...JIUQUTANG, name: '九曲堂公有市場' }, { ...JIUQUTANG, district: '鳳山區' }], kaohsiungVenues);
    expect(byVenue.size).toBe(0);
    expect(problems).toEqual([
      '標定點「九曲堂公有市場」（大樹區）對不到場地：名稱要和審核紀錄「要手動」那張表一字不差',
      '標定點「九曲堂市場」（鳳山區）對不到場地：名稱要和審核紀錄「要手動」那張表一字不差',
    ]);
  });

  it('資料沒寫區的場地只比名稱：和同名、有寫區的場地分不出來時列出來', () => {
    const both = [...kaohsiungVenues, venue({ id: 'N099', name: '九曲堂市場', district: null })];
    expect(matchPins([JIUQUTANG], both).problems).toEqual(['標定點「九曲堂市場」（大樹區）對到 2 個場地（N027、N099），分不出是哪一個']);
  });

  it('沒寫區的場地（基隆）標了兩個點（寫了兩個不同的區）：第二個列出來', () => {
    const keelung = [venue({ id: 'N008', name: '測試公有零售市場', addresses: ['基隆市測試路1號'] })];
    const xinyi = { ...JIUQUTANG, name: '測試公有零售市場', district: '信義區', lng: 121.756043, lat: 25.129012 };
    const { byVenue, problems } = matchPins([xinyi, { ...xinyi, district: '仁愛區' }], keelung);
    expect([...byVenue.entries()]).toEqual([['N008', xinyi]]);
    expect(problems).toEqual(['「測試公有零售市場」（N008）有兩個標定點']);
  });
});

describe('估計位置加上標定點、分類、只輸出標定的場地', () => {
  // 測試用：N060 有公廁資料估計（在區界內）、N061 有確切位置、N062 的公廁估計落在海上（赤崁那種）、
  // N063 的標定點在海上（區界外 500 公尺以上）
  const SEA = { lng: 120.1, lat: 22.5 };
  const toiletEstimate = (p: { lng: number; lat: number }, address: string): NationalEstimate => ({
    ...p,
    method: 'toilet',
    errorM: 500,
    basis: '公廁資料（測試用）',
    address,
  });
  const venues = [
    venue({ id: 'N027', name: '九曲堂市場', district: '大樹區', addresses: ['高雄市大樹區久堂村中興街市場巷21號'] }),
    venue({
      id: 'N040',
      name: '中都市場',
      district: '三民區',
      kind: '夜市',
      legal: '合法夜市',
      addresses: ['高雄市三民區測試路1號'],
      sessions: [{ sessionType: '夜市', recurrence: '每天', opensAt: '17:00', closesAt: '23:00', note: '' }],
      sessionDataset: '95760',
      sessionSource: NIGHT_SOURCE,
    }),
    venue({ id: 'N060', name: '測試甲市場', district: '三民區', addresses: ['高雄市三民區測試路2號'] }),
    venue({ id: 'N061', name: '測試乙市場', district: '三民區', addresses: ['高雄市三民區測試路3號'] }),
    venue({ id: 'N062', name: '測試丙市場', district: '大樹區', addresses: ['高雄市大樹區測試路4號'] }),
    venue({ id: 'N063', name: '測試丁市場', district: '旗津區', addresses: ['高雄市旗津區測試路5號'] }),
    venue({ id: 'N064', name: '沒有標定點的市場', district: '三民區', addresses: ['高雄市三民區測試路6號'] }),
  ];
  const pins: NationalPin[] = [
    JIUQUTANG,
    ZHONGDU,
    { ...ZHONGDU, name: '測試甲市場', lng: 120.3001 },
    { ...ZHONGDU, name: '測試乙市場', lng: 120.3002 },
    { ...JIUQUTANG, name: '測試丙市場', lng: 120.4101 },
    { ...JIUQUTANG, name: '測試丁市場', district: '旗津區', lng: 120.2581, lat: 22.5481 },
  ];
  const { byVenue, problems: matchProblems } = matchPins(pins, venues);
  const located = new Map<string, NationalLocated>([
    ['N061', { lng: 120.3, lat: 22.65, method: 'doorplate_exact', address: '高雄市三民區測試路3號', district: '三民區' }],
  ]);
  const dataEstimates = new Map<string, NationalEstimate>([
    ['N060', toiletEstimate({ lng: 120.31, lat: 22.65 }, '高雄市三民區測試路2號')],
    ['N062', toiletEstimate(SEA, '高雄市大樹區測試路4號')],
  ]);
  const dataEstimate = (v: NationalVenue) => dataEstimates.get(v.id) ?? null;
  const outcomes = classifyOutcomes(
    venues,
    (v) => located.get(v.id) ?? null,
    estimateWithPins(dataEstimate, byVenue, KAOHSIUNG_BOUNDARIES),
    KAOHSIUNG_BOUNDARIES,
    KAOHSIUNG,
    { doorplate: false, toilets: true },
  );
  // 同一批場地沒有標定檔時的分類（和原本的轉檔一樣）
  const outcomesWithoutPins = classifyOutcomes(venues, (v) => located.get(v.id) ?? null, dataEstimate, KAOHSIUNG_BOUNDARIES, KAOHSIUNG, {
    doorplate: false,
    toilets: true,
  });
  const byId = (id: string) => outcomes.find((o) => o.venue.id === id);

  it('資料估不出來的用標定點；資料估得出來又在區界內的照資料（不蓋掉）；資料估的點在區界外才換成標定點', () => {
    expect(matchProblems).toEqual([]);
    expect(byId('N027')).toMatchObject({ group: 'estimated', serverDistrict: '大樹區', estimate: pinEstimate(JIUQUTANG, venues[0]!) });
    expect(byId('N027')?.estimate).toEqual({
      method: 'pin',
      lng: 120.419415,
      lat: 22.658403,
      errorM: 30,
      basis: '國土測繪中心臺灣通用電子地圖標示「九曲堂市場」',
      address: '高雄市大樹區久堂村中興街市場巷21號',
      district: '大樹區',
    });
    expect(byId('N060')?.estimate?.method).toBe('toilet');
    expect(byId('N061')?.group).toBe('located');
    expect(byId('N062')).toMatchObject({ group: 'estimated', estimate: { method: 'pin', lng: 120.4101 } });
    // 沒有標定點的：照資料（估不出來就是要手動，原因和沒有標定檔時一樣）
    expect(byId('N064')).toMatchObject({ group: 'manual', reason: '地址對不到公廁資料，也估不出位置' });
    expect(outcomes.filter(isPinned).map((o) => o.venue.id)).toEqual(['N027', 'N040', 'N062']);
  });

  it('沒有標定點時和原本一樣：estimateWithPins 不改資料的估計（落在區界外的照樣要手動）', () => {
    const plain = estimateWithPins(dataEstimate, new Map(), KAOHSIUNG_BOUNDARIES);
    for (const v of venues) expect(plain(v)).toBe(dataEstimate(v));
    expect(outcomesWithoutPins.find((o) => o.venue.id === 'N062')).toMatchObject({ group: 'manual', reason: '估計位置不在本縣市的區界內' });
  });

  it('分類之後的檢查：資料已經找得到位置的請從標定檔拿掉；標定點在區界外的列出原因', () => {
    expect(byId('N063')).toMatchObject({ group: 'manual', reason: '估計位置不在本縣市的區界內' });
    expect(pinOutcomeProblems(outcomes, byVenue)).toEqual([
      '「測試甲市場」（N060）資料已經找得到估計位置，標定點不用：請從標定檔拿掉',
      '「測試乙市場」（N061）資料已經找得到確切位置，標定點不用：請從標定檔拿掉',
      '標定點「測試丁市場」：估計位置不在本縣市的區界內',
    ]);
  });

  it('標定點寫了 replaces：資料的確切位置、估計位置都換成標定點，審核紀錄寫資料原本的位置和相距幾公尺', () => {
    const replacing: NationalPin[] = [
      { ...ZHONGDU, name: '測試甲市場', lng: 120.3001, replaces: '測試用：營業範圍是一段路' },
      { ...ZHONGDU, name: '測試乙市場', lng: 120.3002, replaces: '測試用：門牌只對到範圍一端' },
    ];
    const match = matchPins(replacing, venues);
    const dataLocate = (v: NationalVenue) => located.get(v.id) ?? null;
    const result = classifyOutcomes(
      venues,
      locateWithPins(dataLocate, match.byVenue),
      estimateWithPins(dataEstimate, match.byVenue, KAOHSIUNG_BOUNDARIES),
      KAOHSIUNG_BOUNDARIES,
      KAOHSIUNG,
      { doorplate: false, toilets: true },
    );
    const of = (id: string) => result.find((o) => o.venue.id === id);
    expect(of('N060')).toMatchObject({ group: 'estimated', located: null, estimate: { method: 'pin', lng: 120.3001, lat: 22.6456 } });
    expect(of('N061')).toMatchObject({ group: 'estimated', located: null, estimate: { method: 'pin', lng: 120.3002, lat: 22.6456 } });
    // 沒有標定點的不受影響
    expect(of('N064')).toMatchObject({ group: 'manual' });
    expect(pinOutcomeProblems(result, match.byVenue)).toEqual([]);
    expect(pinLocations(result, KAOHSIUNG).map((l) => l.name)).toEqual(['測試甲市場', '測試乙市場']);
    expect(pinReplacements(venues, match.byVenue, dataLocate, dataEstimate)).toEqual({
      notes: [
        { dataset: '59855', name: '測試甲市場', note: '標定點取代資料的估計位置（誤差約 500 公尺），相距 1128 公尺：測試用：營業範圍是一段路' },
        {
          dataset: '59855',
          name: '測試乙市場',
          note: '標定點取代資料的門牌確切位置（高雄市三民區測試路3號），相距 490 公尺：測試用：門牌只對到範圍一端',
        },
      ],
      problems: [],
    });
  });

  it('replaces 只用在資料找得到位置的場地：資料本來就找不到位置的列問題（請拿掉 replaces）；沒寫的照原本的規則', () => {
    const match = matchPins([{ ...JIUQUTANG, replaces: '測試用：多寫的' }, ZHONGDU], venues);
    const dataLocate = (v: NationalVenue) => located.get(v.id) ?? null;
    expect(pinReplacements(venues, match.byVenue, dataLocate, dataEstimate)).toEqual({
      notes: [],
      problems: ['「九曲堂市場」（N027）資料本來就找不到位置，標定點的 replaces 用不到：請拿掉 replaces'],
    });
    // 沒寫 replaces：locateWithPins 不改資料的確切位置
    const plain = locateWithPins(dataLocate, byVenue);
    for (const v of venues) expect(plain(v)).toBe(dataLocate(v));
  });

  it('只輸出標定的場地：估計位置 CSV＋有時段的才有時段 CSV；經緯度、誤差就是標定點；過 App 的匯入檢查', () => {
    const files = buildNationalFiles(outcomes.filter(isPinned), KAOHSIUNG);
    expect(files.map((f) => `${f.folder}/${f.fileName}`)).toEqual([
      `${NATIONAL_FOLDERS.estimated}/公有零售市場基本資料（2017 年）.csv`,
      `${NATIONAL_FOLDERS.estimatedSessions}/夜市資料（2018 年）.csv`,
    ]);
    expect(files[0]?.rows.slice(1).map((r) => [r[0], r[6], r[7], r[8]])).toEqual([
      ['九曲堂市場', '120.419415', '22.658403', '30'],
      ['中都市場', '120.2965', '22.6456', '120'],
      ['測試丙市場', '120.4101', '22.658403', '30'],
    ]);
    expect(files[1]?.rows.slice(1)).toEqual([['', '中都市場', '高雄市三民區', '夜市', '每天', '17:00', '23:00', '']]);
    expect(checkNationalFiles(files, TODAY)).toEqual([]);
  });

  it('位置確認檔：伺服器會判的區代碼、和 CSV 同一個點與依據；過寫入包的位置確認檢查', () => {
    const locations = pinLocations(outcomes, KAOHSIUNG);
    expect(locations).toEqual([
      { name: '九曲堂市場', district_code: '64000150', lng: 120.419415, lat: 22.658403, basis: JIUQUTANG.basis },
      { name: '中都市場', district_code: '64000050', lng: 120.2965, lat: 22.6456, basis: ZHONGDU.basis },
      { name: '測試丙市場', district_code: '64000150', lng: 120.4101, lat: 22.658403, basis: JIUQUTANG.basis },
    ]);
    expect(checkLocations(JSON.parse(JSON.stringify(locations)))).toEqual([]);
  });

  it('資料沒寫區的場地（基隆）：區用標定點的區，地址補上這一區', () => {
    const keelungVenue = venue({ id: 'N008', name: '測試公有零售市場', addresses: ['基隆市測試路1號'] });
    const xinyi: NationalPin = { ...JIUQUTANG, name: '測試公有零售市場', district: '信義區', lng: 121.756043, lat: 25.129012 };
    const match = matchPins([xinyi], [keelungVenue]);
    const keelungOutcomes = classifyOutcomes(
      [keelungVenue],
      () => null,
      estimateWithPins(() => null, match.byVenue, KEELUNG_BOUNDARIES),
      KEELUNG_BOUNDARIES,
      KEELUNG,
      { doorplate: false, toilets: true },
    );
    expect(keelungOutcomes[0]).toMatchObject({ group: 'estimated', serverDistrict: '信義區', estimate: { district: '信義區' } });
    const files = buildNationalFiles(keelungOutcomes.filter(isPinned), KEELUNG);
    expect(files[0]?.rows[1]?.[3]).toBe('基隆市信義區測試路1號');
    expect(checkNationalFiles(files, TODAY)).toEqual([]);
    expect(pinLocations(keelungOutcomes, KEELUNG)).toEqual([
      { name: '測試公有零售市場', district_code: '10017070', lng: 121.756043, lat: 25.129012, basis: JIUQUTANG.basis },
    ]);
  });

  it('審核紀錄：標定檔那一行、數字的「底圖標定」、標定的場地表格、全部場地表的位置寫法', () => {
    const input = {
      ctx: KAOHSIUNG,
      today: TODAY,
      reads: [],
      merged: { venues, unmatched: [] },
      skipped: [],
      notes: [],
      doorplate: null,
      toilets: null,
    };
    const report = reviewMarkdown({
      ...input,
      outcomes,
      files: buildNationalFiles(outcomes.filter(isPinned), KAOHSIUNG),
      pins: { count: pins.length },
    });
    expect(report.summary).toContain('標定檔 6 個點：底圖標定 3 個場地（只輸出這些）');
    expect(report.markdown).toContain('、估計位置 4（資料集座標 0、公廁資料 1、底圖標定 3）、要手動 2');
    expect(report.markdown).toContain('## 底圖標定的場地（標定檔）\n\n標定檔 6 個點，對到 3 個場地。');
    expect(report.markdown).toContain('| N027 | 九曲堂市場 | 大樹區 | 30 公尺 | 國土測繪中心臺灣通用電子地圖標示「九曲堂市場」 |');
    expect(report.markdown).toContain('| 九曲堂市場 | 公有市場 | 公有市場 | 大樹區 | 估計（底圖標定，誤差約 30 公尺） |');
    // 沒有標定檔：沒有這一段，數字那一行和原本一字不差
    const plain = reviewMarkdown({ ...input, outcomes: outcomesWithoutPins, files: buildNationalFiles(outcomesWithoutPins, KAOHSIUNG) });
    expect(plain.markdown).not.toContain('底圖標定');
    expect(plain.markdown).not.toContain('標定檔');
    expect(plain.markdown).toContain('- 確切位置 1（門牌 1、主號門牌 0）、估計位置 1（資料集座標 0、公廁資料 1）、要手動 5\n');
    expect(plain.summary.join('\n')).not.toContain('標定檔');
  });
});
