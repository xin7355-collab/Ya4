/**
 * scripts/data/taichung 的離線測試（drafts.ts 轉檔邏輯、review.ts 審核頁）。
 *
 * 轉出的 CSV 一定要讓 App 的匯入檢查全部通過，所以直接用 App 自己的 prepareVenueImport、prepareSessionImport、
 * parseContactPhone 驗，不在這裡另外抄一份規則：App 改了規則，這裡會跟著失敗。
 * 測試資料是照市府資料實際的寫法縮小的（全形數字、國字路段、里名、分機、截斷的字）。
 */
import { describe, expect, it, jest } from '@jest/globals';

import { COORDINATE_SOURCE_DATASETS } from '@/constants/attribution';
import { KNOWN_OPEN_DATASETS } from '@/constants/openDataSources';
import { initialImportSourceForm, sourceTitleFromFileName } from '@/lib/adminImport';
import { parseContactPhone } from '@/lib/contactPhone';
import { decodeCsvBytes } from '@/lib/csvFile';
import { toCsvText } from '@/lib/csvParse';
import { mapHeader } from '@/lib/importCsvShared';
import { SESSION_IMPORT_TEMPLATE_HEADER, prepareSessionImport } from '@/lib/importSessionCsv';
import {
  ESTIMATE_ERROR_MAX_M as APP_ESTIMATE_ERROR_MAX_M,
  VENUE_ESTIMATE_COLUMNS,
  VENUE_IMPORT_COLUMNS,
  VENUE_IMPORT_TEMPLATE_HEADER,
  prepareVenueImport,
} from '@/lib/importVenueCsv';

import {
  COARSE_ESTIMATE_M,
  DATASET_COORD_ERROR_M,
  DATASETS,
  DOORPLATE_DATASET,
  DRAFT_FOLDERS,
  ESTIMATED_VENUE_CSV_HEADER,
  ESTIMATE_ERROR_MAX_M,
  ESTIMATE_METHOD_LABEL,
  INPUT_FILES,
  MANUAL_LIST_FILE_NAME,
  MAX_BASE_SPREAD_M,
  MAX_INTERSECTION_GAP_M,
  MAX_NEIGHBOR_NUMBER_GAP,
  MAX_NEIGHBOR_SPAN_M,
  SESSION_CSV_HEADER,
  TAICHUNG_DISTRICTS,
  VENUE_CSV_HEADER,
  baseNumber,
  buildDrafts,
  cleanAddress,
  convertSession,
  coordText,
  createDoorplateMatcher,
  createEstimateCollector,
  csvFilesWithUnreadableText,
  csvRecords,
  derivedAliases,
  distanceM,
  districtCode,
  districtFromDoorplateCode,
  doorplateKey,
  doorplateNumber,
  doorplateTargets,
  dropVillage,
  errorMeters,
  estimateFromPlan,
  estimatePlan,
  estimateTargets,
  estimateTargetsFor,
  estimateVenue,
  formatWeekdays,
  isFloorPlate,
  locateVenue,
  mergeVenues,
  nameKey,
  normalizeTaichungPhone,
  normalizeText,
  parseAddress,
  parseCsvText,
  parseDays,
  parseDistrict,
  parseHours,
  readAwards,
  readCommissioned,
  readDatasets,
  readNightMarkets,
  readPublicMarkets,
  readTouristSpots,
  toCsvFile,
  zhNumberValue,
  zhNumeralsToDigits,
  twd97ToWgs84,
  type AddressRegion,
  type AwardVenue,
  type DoorplateFormat,
  type DoorplateScanResult,
  type EstimatePlan,
  type EstimateScan,
  type MergeInput,
} from '../drafts';
import { appleMapsPinUrl, appleMapsSearchUrl, escapeHtml, renderReviewHtml } from '../review';

// 刻意不載入 @types/node（理由見 src/components/common/__tests__/icons.test.ts）；__dirname 由 jest 的 CommonJS 包裝提供
declare const __dirname: string;
const { readFileSync } = jest.requireActual<{ readFileSync(path: string, encoding: 'utf8'): string }>('node:fs');

const TODAY = '2026-12-05';
const DOORPLATE_HEADER =
  '省市縣市代碼,鄉鎮市區代碼,村里,鄰,街、路段,地區,巷,弄,號,TWD97橫坐標,TWD97縱坐標,WGS84經度,WGS84緯度';

/** 門牌檔的一列（只填比對會用到的欄位） */
function plate(code: string, street: string, no: string, lng: number, lat: number, lane = '', alley = '', area = ''): string {
  return ['66', code, '某里', '001', street, area, lane, alley, no, '0', '0', String(lng), String(lat)].join(',');
}

function scanOf(targets: Parameters<typeof createDoorplateMatcher>[0], lines: readonly string[]): DoorplateScanResult {
  const m = createDoorplateMatcher(targets);
  for (const line of lines) if (!m.consume(line)) break;
  return m.result();
}

/** 沒有估計用的門牌（第二次沒有讀）：對不到門牌的場地全部是「要手動新增」 */
const noEstimates = (): EstimateScan => createEstimateCollector({ streets: new Set(), villages: new Set() }).result();

/** 用 App 的讀檔流程讀轉出的 CSV（BOM、UTF-8 嚴格檢查） */
function decodeLikeApp(text: string): string {
  const decoded = decodeCsvBytes(new TextEncoder().encode(text));
  if (!decoded.ok) throw new Error(`App 讀不了這個檔案：${JSON.stringify(decoded)}`);
  return decoded.text;
}

function award(over: Partial<AwardVenue>): AwardVenue {
  return {
    name: '測試公有零售市場',
    district: '西區',
    year: 114,
    nature: '早市',
    address: '',
    hours: '07:00 - 13:00',
    days: '每週一休市',
    closed: false,
    sessionUnreadable: false,
    ...over,
  };
}

const EMPTY_INPUT: MergeInput = { publicMarkets: [], awards: [], commissioned: [], nightMarkets: [], touristSpots: [] };

describe('文字正規化與國字數字', () => {
  it('全形轉半形、台→臺、去掉空白與看不到的方向標記', () => {
    expect(normalizeText('台中市　西屯區 １２３號‎')).toBe('臺中市西屯區123號');
  });

  it.each([
    ['十', 10],
    ['十一', 11],
    ['二十', 20],
    ['二十一', 21],
    ['一百零五', 105],
    ['三', 3],
    ['', null],
  ])('%s → %s', (run, value) => {
    expect(zhNumberValue(run)).toBe(value);
  });

  it('路名裡的國字數字換成阿拉伯數字（門牌檔寫國字、市場資料常寫阿拉伯數字）', () => {
    expect(zhNumeralsToDigits('三民路二段')).toBe('3民路2段');
    expect(zhNumeralsToDigits('大墩十一街')).toBe('大墩11街');
    expect(zhNumeralsToDigits('中工三路')).toBe('中工3路');
  });
});

describe('行政區（與 seed 的內政部代碼一致）', () => {
  const seed = readFileSync([__dirname, '..', '..', '..', '..', 'supabase/seed/01_admin_areas.sql'].join('/'), 'utf8');
  const seedDistricts = [...seed.matchAll(/\('(66000\d{3})', '66000', '([^']+)'/g)].map((m) => [m[1], m[2]]);

  it('29 個區的名稱與代碼都和 seed 相同', () => {
    expect(seedDistricts).toHaveLength(29);
    expect(TAICHUNG_DISTRICTS).toHaveLength(29);
    for (const [code, name] of seedDistricts) {
      expect(districtCode(name ?? '')).toBe(code);
    }
  });

  it('門牌檔的 7 碼代碼 → 區名（照內政部順序）', () => {
    expect(districtFromDoorplateCode('6600100')).toBe('中區');
    expect(districtFromDoorplateCode('6602200')).toBe('大安區');
    expect(districtFromDoorplateCode('6602900')).toBe('和平區');
    expect(districtFromDoorplateCode('6603000')).toBeNull();
    expect(districtFromDoorplateCode('6500100')).toBeNull();
  });

  it('開放資料的區欄位：有沒有「區」、有沒有縣市都認得', () => {
    expect(parseDistrict('西屯')).toBe('西屯區');
    expect(parseDistrict('臺中市南屯區')).toBe('南屯區');
    expect(parseDistrict('台中市南區')).toBe('南區');
    expect(parseDistrict('板橋區')).toBeNull();
  });
});

describe('地址 → 門牌', () => {
  it.each([
    ['后里里復興街99巷27號', '復興街99巷27號'],
    ['頂街里沙田路二段707號', '沙田路二段707號'],
    ['上新里三民街88號', '三民街88號'],
    ['大誠里16鄰大誠街39巷2號', '大誠街39巷2號'],
    ['大里路100號', '大里路100號'],
    ['中里一路5號', '中里一路5號'],
    // 鄉的村（苗栗縣、南投縣…）
    ['廣盛村新生路30號', '新生路30號'],
    ['東村4鄰民生街13號', '民生街13號'],
    ['泰和村8鄰太麻里街140號', '太麻里街140號'],
    ['中興新村光華2路13號', '光華2路13號'],
    ['新村路10號', '新村路10號'],
    ['眷村街3號', '眷村街3號'],
    // 沒有路名的鄉下地址不拿（要靠村名找門牌）
    ['六桂村238之13號', '六桂村238之13號'],
  ])('拿掉里與鄰：%s → %s', (input, expected) => {
    expect(dropVillage(input)).toBe(expected);
  });

  it('路段、巷、弄、之號、號都拆對', () => {
    expect(parseAddress('臺中市龍井區沙田路五段30巷50-2弄1號')).toEqual({
      district: '龍井區',
      street: '沙田路5段',
      area: '',
      lane: '30',
      alley: '50之2',
      number: '1',
    });
    expect(parseAddress('臺中市大肚區頂街里沙田路二段707號')).toMatchObject({ street: '沙田路2段', number: '707' });
    expect(parseAddress('臺中市北區錦南街50-2號')?.number).toBe('50之2');
    expect(parseAddress('臺中市西屯區何福里河南路一段124、125號')?.number).toBe('124');
  });

  it('沒寫區的地址用另一欄的區；沒有路名回傳 null；只有路段沒有門牌就沒有鍵', () => {
    expect(parseAddress('松竹里河北路3段111號', '北屯區')).toMatchObject({ district: '北屯區', street: '河北路3段' });
    expect(parseAddress('臺中市大甲區孟春里中山段467地號')).toBeNull();
    const segment = parseAddress('臺中市西屯區文華路段(逢甲大學原側門口至福星路)');
    expect(segment?.number).toBe('');
    expect(segment && doorplateKey(segment)).toBeNull();
    expect(parseAddress('臺中市北屯區昌平路二段金谷巷')).toMatchObject({ area: '金谷巷', number: '' });
  });

  it('市場資料的寫法和門牌檔的寫法得到同一個鍵', () => {
    const market = parseAddress('臺中市南屯區大墩11街66號');
    const scan = scanOf(market ? [market] : [], [DOORPLATE_HEADER, plate('6600700', '大墩十一街', '６６號', 120.6526, 24.1489)]);
    expect(market && scan.exact.get(doorplateKey(market) ?? '')).toMatchObject({ lng: 120.6526, lat: 24.1489, count: 1 });
  });

  it('門牌檔的號：樓層不要、「之」號保留', () => {
    expect(doorplateNumber('５１號十樓之１')).toBe('51');
    expect(doorplateNumber('２之３之２號')).toBe('2之3之2');
    expect(doorplateNumber('地下一層')).toBeNull();
    expect(baseNumber('2之3之2')).toBe('2');
  });

  it('輸出的地址：半形、去里、補臺中市與區、拿掉多餘空白與看不到的字', () => {
    expect(cleanAddress('臺中市北屯區東山路一段 383 號', '北屯區')).toBe('臺中市北屯區東山路一段383號');
    expect(cleanAddress('臺中市東區旱溪東路一段 (振興路口)', '東區')).toBe('臺中市東區旱溪東路一段(振興路口)');
    expect(cleanAddress('臺中市大肚區頂街里沙田路二段707號', '大肚區')).toBe('臺中市大肚區沙田路二段707號');
    expect(cleanAddress('忠勇路23之12號', '南屯區')).toBe('臺中市南屯區忠勇路23之12號');
    expect(cleanAddress('臺中市南區忠孝路１８１號‎', '南區')).toBe('臺中市南區忠孝路181號');
    // 地址裡已經有區就照地址的，不會變成「西屯區南屯區…」
    expect(cleanAddress('臺中市南屯區忠勇路1號', '西屯區')).toBe('臺中市南屯區忠勇路1號');
  });
});

describe('門牌檔比對（逐行，不整份載入）', () => {
  const target = parseAddress('臺中市西區大明街9號');
  const targets = target ? [target] : [];

  it('只記要找的地址；同一棟的各樓層算同一個門牌', () => {
    const scan = scanOf(targets, [
      '﻿' + DOORPLATE_HEADER,
      plate('6600400', '大明街', '９號', 120.6728, 24.1384),
      plate('6600400', '大明街', '９號三樓', 120.6728, 24.1384),
      plate('6600400', '大明街', '１１號', 120.6729, 24.1385),
      plate('6600100', '大明街', '９號', 120.1, 24.1),
    ]);
    expect(scan.rows).toBe(4);
    expect(scan.exact.size).toBe(1);
    expect(scan.exact.get(doorplateKey(targets[0]!) ?? '')).toMatchObject({ count: 2, maxSpreadM: 0 });
    expect(scan.headerProblem).toBeNull();
  });

  it('同一個號碼有樓層門牌也有正門牌：用正門牌的座標，不管哪一筆先讀到', () => {
    // 后里第一市場（四村路121號）：先讀到的「１２１號二樓之２」在後棟，離正門牌 45 公尺
    const t = parseAddress('臺中市后里區四村路121號');
    const upstairs = plate('6601500', '四村路', '１２１號二樓之２', 120.712807, 24.30613);
    const ground = plate('6601500', '四村路', '１２１號', 120.71322, 24.305979);
    const hitOf = (lines: readonly string[]) => scanOf(t ? [t] : [], [DOORPLATE_HEADER, ...lines]).exact.get(doorplateKey(t!) ?? '');
    for (const lines of [[upstairs, ground], [ground, upstairs]]) {
      expect(hitOf(lines)).toMatchObject({ lng: 120.71322, lat: 24.305979, count: 2 });
      expect(hitOf(lines)?.maxSpreadM).toBeGreaterThan(40);
    }
    // 只有樓層門牌：用先讀到的那一筆（比對不到比釘在同一棟的樓上更糟）
    expect(hitOf([upstairs, plate('6601500', '四村路', '１２１號三樓', 120.72, 24.31)])).toMatchObject({ lng: 120.712807, count: 2 });
  });

  it('主號對照：正門牌 → 同號的樓層門牌 → 「之」號，讀到的順序不影響', () => {
    const t = parseAddress('臺中市西區大明街9之5號');
    const rows = [
      plate('6600400', '大明街', '９之１號', 120.7, 24.2),
      plate('6600400', '大明街', '９號二樓', 120.6727, 24.1383),
      plate('6600400', '大明街', '９號', 120.6728, 24.1384),
    ];
    const lngOf = (lines: readonly string[]) =>
      scanOf(t ? [t] : [], [DOORPLATE_HEADER, ...lines]).base.get(doorplateKey(t!, true) ?? '')?.lng;
    expect([lngOf(rows), lngOf([...rows].reverse())]).toEqual([120.6728, 120.6728]);
    expect([lngOf(rows.slice(0, 2)), lngOf(rows.slice(0, 2).reverse())]).toEqual([120.6727, 120.6727]);
    expect(lngOf(rows.slice(0, 1))).toBe(120.7);
  });

  it('看得出樓層門牌：號碼後面還有字的才是；「之」號、「號之」不是樓層', () => {
    for (const cell of ['１２１號二樓之２', '９號地下一層', '１７０號地下一層', '８號之１０三樓']) expect([cell, isFloorPlate(cell)]).toEqual([cell, true]);
    for (const cell of ['１２１號', '２之３之２號', '８號之１０', '地下一層', '']) expect([cell, isFloorPlate(cell)]).toEqual([cell, false]);
  });

  it('主號對照用「9號」那一筆的座標，不是先讀到的「9之1號」', () => {
    const t = parseAddress('臺中市西區大明街9之5號');
    const scan = scanOf(t ? [t] : [], [
      DOORPLATE_HEADER,
      plate('6600400', '大明街', '９之１號', 120.7, 24.2),
      plate('6600400', '大明街', '９號', 120.6728, 24.1384),
    ]);
    expect(t && scan.exact.get(doorplateKey(t) ?? '')).toBeUndefined();
    expect(t && scan.base.get(doorplateKey(t, true) ?? '')).toMatchObject({ lng: 120.6728, lat: 24.1384, count: 2 });
  });

  it('不是臺中市、沒有號、座標不是數字的列略過並計數', () => {
    const scan = scanOf(targets, [
      DOORPLATE_HEADER,
      plate('6500100', '大明街', '９號', 121, 25),
      plate('6600400', '大明街', '地下室', 120.6, 24.1),
      ['66', '6600400', '某里', '001', '大明街', '', '', '', '９號', '0', '0', '', ''].join(','),
    ]);
    expect(scan.rows).toBe(3);
    expect(scan.skipped).toBe(3);
    expect(scan.exact.size).toBe(0);
  });

  it('欄位改名就停下來說明（不默默全部對不到）', () => {
    const m = createDoorplateMatcher(targets);
    expect(m.consume('代碼,街路,號,經度,緯度')).toBe(false);
    expect(m.result().headerProblem).toContain('WGS84經度');
  });

  it('有引號的列也讀得對', () => {
    const quoted = ['66', '6600400', '"某里"', '001', '"大明街"', '', '', '', '"９號"', '0', '0', '120.6728', '24.1384'].join(',');
    const scan = scanOf(targets, [DOORPLATE_HEADER, quoted]);
    expect(scan.exact.size).toBe(1);
  });

  it('距離（Haversine）大約正確：緯度差 0.001 度約 111 公尺', () => {
    expect(distanceM({ lng: 120, lat: 24 }, { lng: 120, lat: 24.001 })).toBeGreaterThan(110);
    expect(distanceM({ lng: 120, lat: 24 }, { lng: 120, lat: 24.001 })).toBeLessThan(112);
  });
});

describe('電話：和 App 的 parseContactPhone 一字不差', () => {
  it.each(['(04)22241440', '(04)22289111分機31537', '(04)22289111轉31546', '04-2222-3333', '(04)2222333'])('%s', (raw) => {
    const ours = normalizeTaichungPhone(raw);
    const app = parseContactPhone(raw);
    expect(app.kind).toBe('ok');
    expect(ours?.text).toBe(app.kind === 'ok' ? app.phone.text : 'x');
  });

  it('市府總機標出來；看不懂的回傳 null', () => {
    expect(normalizeTaichungPhone('(04)22289111分機31537')?.switchboard).toBe(true);
    expect(normalizeTaichungPhone('(04)22241440')?.switchboard).toBe(false);
    expect(normalizeTaichungPhone('請洽管理室')).toBeNull();
    expect(normalizeTaichungPhone('(02)23456789')).toBeNull();
  });
});

describe('營業時段', () => {
  it('營運時間：簡單、寫法不同、攤位與鋪位分開、看不懂', () => {
    expect(parseHours('16:00 - 01:00')).toEqual({ opensAt: '16:00', closesAt: '01:00', simple: true });
    expect(parseHours('6:00~13:00')).toEqual({ opensAt: '06:00', closesAt: '13:00', simple: true });
    expect(parseHours('攤位:06:00~12:00(飲食攤位10:00~19:30) 鋪位:06:00~21:00')).toEqual({
      opensAt: '06:00',
      closesAt: '12:00',
      simple: false,
    });
    expect(parseHours('已停業')).toBeNull();
    expect(parseHours('25:00 - 26:00')).toBeNull();
  });

  it('營業日：各種寫法 → 星期幾（0＝週一）', () => {
    expect([...(parseDays('每週一休市')?.days ?? [])]).toEqual([1, 2, 3, 4, 5, 6]);
    expect(parseDays('每日營業(春節年初一休市)')).toMatchObject({ extra: '春節年初一休市', simple: true });
    expect([...(parseDays('週三、五、六、日 營業')?.days ?? [])].sort()).toEqual([2, 4, 5, 6]);
    expect([...(parseDays('週二至週日 (週一休市)')?.days ?? [])].sort()).toEqual([1, 2, 3, 4, 5, 6]);
    expect(parseDays('攤位:每週一休市鋪位:每週日休市')).toMatchObject({ simple: false });
    expect(parseDays('')).toBeNull();
    expect(parseDays('不定期')).toBeNull();
  });

  it('星期幾 → App 的營業日寫法', () => {
    expect(formatWeekdays(new Set([0, 1, 2, 3, 4, 5, 6]))).toBe('每天');
    expect(formatWeekdays(new Set([1, 2, 3, 4, 5, 6]))).toBe('每天（週一公休）');
    expect(formatWeekdays(new Set([5, 6]))).toBe('每週六、日');
    expect(formatWeekdays(new Set())).toBeNull();
  });

  it('市場性質對到 App 的時段；不合理的組合要人確認；壞掉的字、看不懂的營業日不轉', () => {
    expect(convertSession(award({ nature: '全日', hours: '11:00 - 22:00', days: '每日營業' }))).toMatchObject({
      ok: true,
      session: { sessionType: '日間市場', recurrence: '每天', opensAt: '11:00', closesAt: '22:00' },
    });
    const morningLate = convertSession(award({ hours: '07:00 - 19:00' }));
    expect(morningLate.ok && morningLate.warnings.join()).toContain('日間市場');
    const nightEarly = convertSession(award({ nature: '夜市', hours: '06:00 - 13:00', days: '每日營業' }));
    expect(nightEarly.ok && nightEarly.warnings.join()).toContain('比較像早市');
    // 營業時間有壞掉的字：原因要講壞掉的字，不能把亂碼當成「看不懂」印出來
    const unreadable = convertSession(award({ days: '每週一休\uFFFD', sessionUnreadable: true }));
    expect(unreadable.ok).toBe(false);
    expect(!unreadable.ok && unreadable.reason).toContain('壞掉的字');
    expect(!unreadable.ok && unreadable.reason).not.toContain('\uFFFD');
    expect(convertSession(award({ days: '' })).ok).toBe(false);
    expect(convertSession(award({ nature: '' })).ok).toBe(false);
  });

  it('括號裡和時段同名的說明不放進備註；其他的放進備註', () => {
    const dusk = convertSession(award({ nature: '黃昏市場', hours: '14:30 - 19:30', days: '每日營業 (黃昏市場)' }));
    expect(dusk.ok && dusk.session.note).toBe('');
    const flea = convertSession(award({ days: '每日營業 (跳蚤市場)' }));
    expect(flea.ok && flea.session.note).toBe('跳蚤市場');
  });

  it('轉出的時段 CSV 讓 App 的匯入檢查全部通過', () => {
    const cases = [
      award({ name: 'A市場', nature: '夜市', hours: '16:00 - 01:00', days: '週一、三、五、六、日 營業' }),
      award({ name: 'B市場', nature: '黃昏市場', hours: '14:30 - 19:30', days: '每日營業 (黃昏市場)' }),
      award({ name: 'C市場', hours: '6:00~13:00', days: '週二至週日 (週一休市)' }),
      award({
        name: 'D市場',
        hours: '攤位:06:00~12:00(飲食攤位10:00~19:30) 鋪位:06:00~21:00(有早午餐、午晚餐)',
        days: '攤位:每週一休市鋪位:每週日休市',
      }),
      award({ name: 'E市場', nature: '夜市', hours: '16:00 - 04:00', days: '每日營業' }),
      award({ name: 'F市場', days: '每日營業(春節年初一休市)' }),
      award({ name: 'G市場', nature: '夜市', days: '週五、六 營業', hours: '16:00 - 00:00' }),
    ];
    const rows = cases.map((a) => {
      const c = convertSession(a);
      if (!c.ok) throw new Error(c.reason);
      return ['', a.name, a.district ?? '', c.session.sessionType, c.session.recurrence, c.session.opensAt, c.session.closesAt, c.session.note];
    });
    const plan = prepareSessionImport(decodeLikeApp(toCsvFile([[...SESSION_CSV_HEADER], ...rows])), TODAY);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.plan.issues).toEqual([]);
    expect(plan.plan.rows).toHaveLength(cases.length);
  });
});

describe('名稱比對與別名', () => {
  it('公有零售市場、區名開頭、觀光、攤販集中區都不影響比對', () => {
    expect(nameKey('大甲第二公有零售市場', '大甲區')).toBe(nameKey('大甲第二市場', '大甲區'));
    expect(nameKey('中華路觀光夜市攤販集中區', '中區')).toBe(nameKey('中華路夜市', '中區'));
    expect(nameKey('梧棲第一公有零售市場', '梧棲區')).toBe(nameKey('梧棲第一市場', '梧棲區'));
    // 一個字的區名不拿掉（「中華路」不是中區＋「華路」）
    expect(nameKey('中華路夜市', '中區')).toBe('中區|中華路夜市');
    // 不同區的同名市場不算同一個
    expect(nameKey('第一市場', '中區')).not.toBe(nameKey('第一市場', '豐原區'));
  });

  it('別名：攤販集中區、觀光夜市、公有零售市場的常見叫法', () => {
    expect(derivedAliases('逢甲觀光夜市攤販集中區')).toEqual(['逢甲觀光夜市', '逢甲夜市']);
    expect(derivedAliases('建國公有零售市場')).toEqual(['建國市場']);
    expect(derivedAliases('建國市場')).toEqual([]);
  });
});

describe('讀資料集：只取用得到的欄位、不讀個資', () => {
  it('優良市集每個市場只留年度最新的一列，已停業、營業時間壞掉的標起來', () => {
    const records = csvRecords(
      '﻿縣市別代碼,區,市場名稱,年度,獲獎類別,優良市集星等,市場性質,市場地址,營運時間,營業/休市日\r\n' +
        '66000,西區,第五公有零售市場,110,優良市集,2,早市,舊地址,"06:00 - 12:00",每週一休市\r\n' +
        '66000,西區,第五公有零售市場,113,優良市集,3,早市,臺中市西區大明街 9 號,"07:00 - 13:00",每週一休市\r\n' +
        '66000,北屯區,太原觀光夜市攤販集中區,109,優良市集,2,夜市,,已停業,\r\n' +
        '66000,霧峰區,霧峰公有零售市場,104,優良市集,3,早市,臺中市霧峰區中正路958-6號,"07:00 - 13:00",每週一休\uFFFD',
    );
    const { items: awards, unreadable } = readAwards(records);
    expect(awards).toHaveLength(3);
    expect(awards.find((a) => a.name === '第五公有零售市場')).toMatchObject({ year: 113, address: '臺中市西區大明街 9 號' });
    expect(awards.find((a) => a.name.startsWith('太原'))?.closed).toBe(true);
    // 市府的檔案最後一列被截斷：壞掉的字在營業日，場地照樣用、營業時段不轉
    expect(awards.find((a) => a.name.startsWith('霧峰'))?.sessionUnreadable).toBe(true);
    expect(unreadable).toEqual([]);
  });

  it('委託經營清冊：只留「○○市場」，承租人姓名不讀、也不會出現在任何輸出', () => {
    const records = csvRecords(
      '序號,縣市別代碼,市場名稱,區,地址,承租人姓名,出租範圍,出租面積_平方公尺,租賃起日,租賃迄日\n' +
        '1,66000,大益超市,西區,忠誠里精誠23街30號,王小明,全部,100,104/9/3,107/9/2\n' +
        '2,66000,春社市場,南屯區,春社里忠勇路23之12號,陳大華,全部,100,108/8/1,111/7/31\n' +
        '3,66000,臺中市建國公有零售市場停車空間,東區,泉源里建成路500號,林小美,全部,100,108/6/12,111/6/11',
    );
    const { items: out, unreadable } = readCommissioned(records);
    expect(unreadable).toEqual([]);
    expect(out).toEqual([
      { name: '春社市場', district: '南屯區', address: '臺中市南屯區春社里忠勇路23之12號', leaseEnd: '111/7/31' },
    ]);
    const merged = mergeVenues({ ...EMPTY_INPUT, commissioned: out });
    const build = buildDrafts(merged, { exact: new Map(), base: new Map() }, noEstimates());
    const everything = JSON.stringify(build) + renderReviewHtml(build, META);
    for (const name of ['王小明', '陳大華', '林小美']) expect(everything).not.toContain(name);
  });

  it('觀光景點：只留名稱像市場、夜市、市集而且有座標的；只取名稱、區、經緯度', () => {
    const records = csvRecords(
      '名稱,鄉鎮,地址,谷歌地點ID,地理座標（緯度）,地理座標（經度）\n' +
        '逢甲觀光夜市,西屯區,文華路,ChIJxxxx,24.17951,120.64632\n' +
        '臺中公園,中區,公園路,ChIJyyyy,24.14,120.68\n' +
        '某市場,中區,某路,ChIJzzzz,,',
    );
    const spots = readTouristSpots(records).items;
    expect(spots).toEqual([{ name: '逢甲觀光夜市', district: '西屯區', lng: 120.64632, lat: 24.17951 }]);
    expect(JSON.stringify(spots)).not.toContain('ChIJ');
  });

  it('公有市場、列管夜市：空白列略過', () => {
    expect(readPublicMarkets([{ 市場名稱: '', 行政區: '東區', 地址: '', 電話: '' }])).toEqual({ items: [], unreadable: [] });
    expect(readNightMarkets([{ 名稱: '昌平夜市攤販集中區', 行政區: '北屯區' }]).items).toEqual([
      { name: '昌平夜市攤販集中區', district: '北屯區' },
    ]);
  });
});

describe('原始資料有壞掉的字（U+FFFD）：不進匯入檔、列在審核頁', () => {
  const AWARD_HEADER = '縣市別代碼,區,市場名稱,年度,獲獎類別,優良市集星等,市場性質,市場地址,營運時間,營業/休市日';

  it('優良市集：最新一列的地址壞掉→用前一年的、列出來；比用到的年度舊的不列；名稱或年度壞掉一律列', () => {
    const { items, unreadable } = readAwards(
      csvRecords(
        `${AWARD_HEADER}\n` +
          '66000,西區,第五公有零售市場,110,優良市集,2,早市,臺中市西區大明\uFFFD 9 號,"06:00 - 12:00",每週一休市\n' +
          '66000,西區,第五公有零售市場,113,優良市集,3,早市,臺中市西區大明街 9 號,"07:00 - 13:00",每週一休市\n' +
          '66000,東區,建國公有零售市場,113,優良市集,3,早市,臺中市東區建成路500號,"06:00 - 13:00",每週一休市\n' +
          '66000,東區,建國公有零售市場,114,優良市集,3,早市,臺中市東區建成路5\uFFFD0號,"06:00 - 13:00",每週一休市\n' +
          '66000,中區,第二公有零售\uFFFD場,113,優良市集,3,早市,臺中市中區三民路二段87號,"06:00 - 13:00",每週一休市\n',
      ),
    );
    expect(items.map((a) => [a.name, a.year])).toEqual([
      ['第五公有零售市場', 113],
      ['建國公有零售市場', 113],
    ]);
    expect(items.every((a) => !a.address.includes('\uFFFD'))).toBe(true);
    expect(unreadable.map((u) => [u.index, u.name, u.columns])).toEqual([
      [4, '建國公有零售市場', ['市場地址']],
      [5, '第二公有零售\uFFFD場', ['市場名稱']],
    ]);
  });

  // 5 份資料集各放幾筆壞掉的字，照市府檔案實際會壞的位置（被截斷的最後一個字、亂碼夾在中間）
  const records = {
    public_markets: csvRecords(
      '市場名稱,行政區,地址,電話\n' +
        '建國市場,東區,臺中市東區建成路500號,(04)22241440\n' +
        '第二市\uFFFD,中區,臺中市中區三民路二段87號,(04)22225290\n' +
        '東勢市場,東勢區,臺中市東勢區三民街88號,(04)2577\uFFFD660\n' +
        '南屯市場,南屯區,臺中市南屯區南屯路二段\uFFFD號,(04)23893383\n',
    ),
    awards: csvRecords(
      `${AWARD_HEADER}\n` +
        '66000,東區,建國公有零售市場,113,優良市集,3,早市,臺中市東區建成路500號,"06:00 - 13:00",每週一休市\n' +
        '66000,東區,建國公有零售市場,114,優良市集,3,早市,臺中市東區建成路5\uFFFD0號,"06:00 - 13:00",每週一休市\n' +
        '66000,霧峰區,霧峰公有零售市場,114,優良市集,3,早市,臺中市霧峰區中正路958-6號,"07:00 - 13:00",每週一休市\n' +
        '66000,霧峰區,霧峰公有零售市場,104,優良市集,3,早市,臺中市霧峰區中正路958-6號,"07:00 - 13:00",每週一休\uFFFD\n' +
        '66000,西屯區,逢甲觀光夜市攤販集中區,114,優良市集,3,夜市,臺中市西屯區文華路,"17:00 - 01:00",每日營\uFFFD\n' +
        '66000,大甲區,大甲第二公有零售市場,11\uFFFD,優良市集,3,早市,臺中市大甲區光明路20號,"06:00 - 13:00",每週一休市\n',
    ),
    commissioned: csvRecords(
      '序號,縣市別代碼,市場名稱,區,地址,承租人姓名,出租範圍,出租面積_平方公尺,租賃起日,租賃迄日\n' +
        '1,66000,大益超市,西區,忠誠里精誠23街30號,王小明,全部,100,104/9/3,107/9/2\n' +
        '2,66000,春社市\uFFFD,南屯區,春社里忠勇路23之12號,陳大華,全部,100,108/8/1,111/7/31\n' +
        '3,66000,上景興市場,北屯區,松竹里河北路3段111號,林小美,全部,100,108/1/7,110/1/6\n',
    ),
    night_markets: csvRecords('名稱,行政區\n逢甲觀光夜市攤販集中區,西屯區\n中華路觀光夜市攤販集\uFFFD,中區\n'),
    tourist_spots: csvRecords(
      '名稱,鄉鎮,地址,谷歌地點ID,地理座標（緯度）,地理座標（經度）\n' +
        '逢甲觀光夜市,西屯區,文華路,ChIJxxxx,24.17951,120.64632\n' +
        '臺中公\uFFFD,中區,公園路,ChIJyyyy,24.14,120.68\n' +
        '忠信市場,西區,五權西路一段,ChIJzzzz,24.14\uFFFD,120.66\n',
    ),
  };
  const { input, unreadable } = readDatasets(records);
  const merged = mergeVenues(input);
  const scan = scanOf(doorplateTargets(merged.venues), [
    DOORPLATE_HEADER,
    plate('6600200', '建成路', '５００號', 120.695437, 24.134452),
    plate('6601000', '三民街', '８８號', 120.830765, 24.253371),
    plate('6600800', '河北路三段', '１１１號', 120.683697, 24.179436),
  ]);
  const build = buildDrafts(merged, scan, noEstimates(), unreadable);
  const review = (n: string) => [...build.reviews, ...build.estimated, ...build.manual].find((r) => r.venue.name === n);

  it('名稱、行政區、地址（觀光景點加座標）壞掉的那一筆不用、列出來；看得出用不到的不列', () => {
    expect(build.unreadable.map((u) => [u.source, u.index, u.name, u.district, u.columns])).toEqual([
      ['public_markets', 2, '第二市\uFFFD', '中區', ['市場名稱']],
      ['public_markets', 4, '南屯市場', '南屯區', ['地址']],
      ['awards', 2, '建國公有零售市場', '東區', ['市場地址']],
      ['awards', 6, '大甲第二公有零售市場', '大甲區', ['年度']],
      // 名稱被截斷就看不出是不是市場：委託經營清冊一律列出
      ['commissioned', 2, '春社市\uFFFD', '南屯區', ['市場名稱']],
      ['night_markets', 2, '中華路觀光夜市攤販集\uFFFD', '中區', ['名稱']],
      ['tourist_spots', 3, '忠信市場', '西區', ['地理座標（緯度）']],
    ]);
    expect(merged.venues.map((v) => v.name).sort()).toEqual(
      ['上景興市場', '建國市場', '東勢市場', '逢甲觀光夜市攤販集中區', '霧峰公有零售市場'].sort(),
    );
  });

  it('沒有任何一個輸出的 CSV 有壞掉的字；匯入檔讓 App 的匯入檢查全部通過', () => {
    expect(csvFilesWithUnreadableText(build)).toEqual([]);
    expect(JSON.stringify([build.files, build.manualRows])).not.toContain('\uFFFD');
    expect(build.files.map((f) => [f.folder, f.kind, f.rows.length - 1])).toEqual([
      [DRAFT_FOLDERS.venues, 'venues', 2],
      [DRAFT_FOLDERS.venues, 'venues', 1],
      [DRAFT_FOLDERS.sessions, 'sessions', 1],
      [DRAFT_FOLDERS.estimatedVenues, 'venues', 1],
      [DRAFT_FOLDERS.manualSessions, 'sessions', 1],
    ]);
    for (const f of build.files) {
      const text = decodeLikeApp(toCsvFile(f.rows));
      const plan = f.kind === 'venues' ? prepareVenueImport(text) : prepareSessionImport(text, TODAY);
      expect(plan.ok).toBe(true);
      if (plan.ok) expect(plan.plan.issues).toEqual([]);
    }
  });

  it('只有電話或營業時間壞掉：場地照樣匯入，壞掉的那一項不放、審核頁說明', () => {
    expect(review('東勢市場')?.venue.phone).toBeNull();
    expect(review('東勢市場')?.flags.join()).toContain('看不懂，沒有放進 CSV');
    const fengjia = review('逢甲觀光夜市攤販集中區');
    expect(fengjia?.located).toBeNull();
    expect(fengjia?.estimate?.method).toBe('tourist_spot');
    expect(fengjia?.session?.ok).toBe(false);
    expect(fengjia?.flags.join()).toContain('壞掉的字');
    expect(build.stats.unreadableSessions).toBe(1);
    // 最新一年壞掉、用前一年的：審核頁標「不是最新年度」
    expect(review('建國市場')?.venue.award?.year).toBe(113);
    expect(review('建國市場')?.flags.join()).toContain('113 年的資料（名單最新是 114 年）');
    // 霧峰 104 年那列（截斷在營業日）已經被 114 年取代：營業時段照 114 年的轉
    expect(review('霧峰公有零售市場')?.session?.ok).toBe(true);
  });

  it('審核頁列出沒有用的資料（資料集名稱＋第幾筆＋哪一欄），摘要也提到', () => {
    const html = renderReviewHtml(build, META);
    expect(html).toContain('原始資料有壞掉的字、沒有用的（7 筆）');
    expect(html).toContain('原始資料有壞掉的字、沒有用：7 筆');
    expect(html).toContain(`「${DATASETS.public_markets.title}」第 4 筆：南屯市場（南屯區），地址有壞掉的字`);
    expect(html).toContain(`「${DATASETS.awards.title}」第 6 筆：大甲第二公有零售市場（大甲區），年度有壞掉的字`);
  });

  it('最後一道檢查：CSV 裡有壞掉的字就說是哪個檔案（命令列看到就停，不寫出檔案）', () => {
    const first = build.files[0]!;
    const tampered = {
      ...build,
      files: build.files.map((f) => (f === first ? { ...f, rows: [...f.rows, ['壞\uFFFD']] } : f)),
      manualRows: [...build.manualRows, ['\uFFFD']],
    };
    expect(csvFilesWithUnreadableText(tampered)).toEqual([`${first.folder}／${first.fileName}`, MANUAL_LIST_FILE_NAME]);
  });
});

const META = {
  generatedOn: TODAY,
  datasets: Object.values(DATASETS),
  doorplate: { title: '門牌', publisher: '臺中市政府數位發展局', url: 'https://example.gov.tw/doorplate', fileName: 'gis.csv', rows: 3 },
  license: '政府資料開放授權條款第1版',
  manualListFileName: '要手動新增的場地.csv',
  estimateMethodLabels: ESTIMATE_METHOD_LABEL,
  coarseEstimateM: COARSE_ESTIMATE_M,
};

describe('合併去重、換座標、輸出', () => {
  const input: MergeInput = {
    publicMarkets: [
      { name: '建國市場', district: '東區', address: '臺中市東區建成路500號', phone: '(04)22241440' },
      { name: '東勢市場', district: '東勢區', address: '臺中市東勢區三民街88號', phone: '(04)25772660' },
      { name: '大新市場', district: '南屯區', address: '臺中市南屯區大墩11街66號', phone: '(04)22289111分機31537' },
    ],
    awards: [
      award({ name: '建國公有零售市場', district: '東區', address: '臺中市東區泉源里建成路500號', hours: '06:00 - 13:00' }),
      award({ name: '東勢第一公有零售市場', district: '東勢區', address: '臺中市東勢區上新里三民街88號', year: 112 }),
      award({
        name: '逢甲觀光夜市攤販集中區',
        district: '西屯區',
        nature: '夜市',
        address: '臺中市西屯區文華路段(逢甲大學原側門口至福星路)',
        hours: '13:00 - 01:00',
        days: '每日營業',
      }),
      award({
        name: '華美市集攤販集中區',
        district: '西屯區',
        nature: '黃昏市場',
        address: '臺中市西屯區寧漢街 (漢口路二段旁)',
        hours: '14:30 - 19:30',
        days: '每日營業 (黃昏市場)',
      }),
      award({ name: '環中夜市攤販集中區', district: '西屯區', nature: '夜市', hours: '已停業', days: '', closed: true, year: 107 }),
    ],
    commissioned: [
      { name: '大新市場', district: '南屯區', address: '臺中市南屯區大業里大墩11街64號', leaseEnd: '108/12/25' },
      { name: '上景興市場', district: '北屯區', address: '臺中市北屯區松竹里河北路3段111號', leaseEnd: '110/1/6' },
    ],
    nightMarkets: [
      { name: '逢甲觀光夜市攤販集中區', district: '西屯區' },
      { name: '環中夜市攤販集中區', district: '西屯區' },
    ],
    touristSpots: [{ name: '逢甲觀光夜市', district: '西屯區', lng: 120.64632, lat: 24.17951 }],
  };
  const merged = mergeVenues(input);
  const byName = (n: string) => merged.venues.find((v) => v.name === n);
  const scan = scanOf(doorplateTargets(merged.venues), [
    DOORPLATE_HEADER,
    plate('6600200', '建成路', '５００號', 120.695437, 24.134452),
    plate('6601000', '三民街', '８８號', 120.830765, 24.253371),
    plate('6600700', '大墩十一街', '６６號', 120.652624, 24.148917),
    plate('6600800', '河北路三段', '１１１號', 120.683697, 24.179436),
  ]);
  const build = buildDrafts(merged, scan, noEstimates());

  it('名稱相同或地址相同的合成一個；名稱用公有零售市場名冊的叫法', () => {
    expect(merged.venues.map((v) => v.name).sort()).toEqual(
      ['上景興市場', '大新市場', '建國市場', '東勢市場', '華美市集攤販集中區', '逢甲觀光夜市攤販集中區'].sort(),
    );
    expect(byName('建國市場')).toMatchObject({ aliases: ['建國公有零售市場'], primarySource: 'public_markets' });
    expect(byName('東勢市場')?.sources).toEqual(expect.arrayContaining(['public_markets', 'awards']));
    expect(byName('大新市場')?.sources).toEqual(expect.arrayContaining(['public_markets', 'commissioned']));
    expect(byName('上景興市場')?.primarySource).toBe('commissioned');
  });

  it('類型與合法性：公有市場；攤販集中區的夜市與市集', () => {
    expect(byName('建國市場')).toMatchObject({ venueKind: '公有市場', legalBasis: '公有市場' });
    expect(byName('逢甲觀光夜市攤販集中區')).toMatchObject({ venueKind: '夜市', legalBasis: '攤販集中區' });
    expect(byName('華美市集攤販集中區')).toMatchObject({ venueKind: '市集場地', legalBasis: '攤販集中區' });
  });

  it('已停業的不放進來；列管夜市還列著的要說', () => {
    expect(merged.excluded).toHaveLength(1);
    expect(merged.excluded[0]?.reason).toContain('列管夜市名單還列著');
  });

  it('座標：門牌完全相符＝確切；只有觀光景點的座標＝估計；都沒有＝手動', () => {
    expect(locateVenue(byName('建國市場')!, scan)).toMatchObject({ method: 'doorplate_exact', lng: 120.695437 });
    expect(locateVenue(byName('逢甲觀光夜市攤販集中區')!, scan)).toBeNull();
    expect(build.estimated.map((r) => [r.venue.name, r.estimate?.method, r.estimate?.errorM])).toEqual([
      ['逢甲觀光夜市攤販集中區', 'tourist_spot', DATASET_COORD_ERROR_M],
    ]);
    expect(build.estimated[0]?.flags.join()).toContain('位置用觀光景點資料的座標，只當估計的');
    expect(locateVenue(byName('華美市集攤販集中區')!, scan)).toBeNull();
    expect(build.manual.map((r) => r.venue.name)).toEqual(['華美市集攤販集中區']);
  });

  it('主號對照分散太廣就不給座標', () => {
    const v = byName('建國市場')!;
    const p = parseAddress(v.addresses[0]!.text, v.district)!;
    const far = { lng: 120, lat: 24, count: 5, maxSpreadM: MAX_BASE_SPREAD_M + 1 };
    expect(locateVenue({ ...v, tourist: null }, { exact: new Map(), base: new Map([[doorplateKey(p, true)!, far]]) })).toBeNull();
  });

  it('要人看的地方：地址不一樣、總機電話、舊年度、只在委託經營清冊', () => {
    const flags = (n: string) => [...build.reviews, ...build.manual].find((r) => r.venue.name === n)?.flags.join('\n') ?? '';
    expect(flags('大新市場')).toContain('各資料集的地址不一樣');
    expect(flags('大新市場')).toContain('市府總機');
    expect(flags('東勢市場')).toContain('112 年的資料（名單最新是 114 年）');
    expect(flags('上景興市場')).toContain('租約到 110/1/6');
    // 同一個地址只是多寫了里，不算不一樣
    expect(flags('建國市場')).not.toContain('各資料集的地址不一樣');
  });

  it('輸出檔：檔名＝資料集名稱（匯入時資料名稱自動帶對）、同名的檔案分資料夾、標題和 App 範本一樣', () => {
    expect(VENUE_CSV_HEADER.join(',')).toBe(VENUE_IMPORT_TEMPLATE_HEADER);
    expect(SESSION_CSV_HEADER.join(',')).toBe(SESSION_IMPORT_TEMPLATE_HEADER);
    expect(build.files.map((f) => [f.folder, f.fileName, f.kind, f.group, f.rows.length - 1])).toEqual([
      [DRAFT_FOLDERS.venues, `${DATASETS.public_markets.title}.csv`, 'venues', 'located', 3],
      [DRAFT_FOLDERS.venues, `${DATASETS.commissioned.title}.csv`, 'venues', 'located', 1],
      [DRAFT_FOLDERS.sessions, `${DATASETS.awards.title}.csv`, 'sessions', 'located', 2],
      [DRAFT_FOLDERS.estimatedVenues, `${DATASETS.awards.title}.csv`, 'venues', 'estimated', 1],
      [DRAFT_FOLDERS.estimatedSessions, `${DATASETS.awards.title}.csv`, 'sessions', 'estimated', 1],
      [DRAFT_FOLDERS.manualSessions, `${DATASETS.awards.title}.csv`, 'sessions', 'manual', 1],
    ]);
    // App 的「資料名稱」預設＝檔名去掉 .csv：每個檔案都要正好是它的資料集名稱
    for (const f of build.files) expect(sourceTitleFromFileName(f.fileName)).toBe(f.dataset.title);
    // App 認得每一個匯入檔，資料來源整個自動填好，而且和這裡核對過的資料集一字不差（src/constants/openDataSources.ts）
    for (const f of build.files) {
      expect(initialImportSourceForm(f.fileName)).toEqual({
        kind: 'gov_open_data',
        title: f.dataset.title,
        publisher: f.dataset.publisher,
        url: f.dataset.url,
      });
    }
    expect(new Set(build.files.map((f) => `${f.folder}/${f.fileName}`)).size).toBe(build.files.length);
    // 審核頁寫的匯入檔一定連資料夾一起（只寫檔名分不出是哪一份）
    const html = renderReviewHtml(build, META);
    for (const f of build.files) expect(html).toContain(`${f.folder}／${f.fileName}`);
    expect(Object.values(INPUT_FILES)).toEqual(['85003.csv', '146991.csv', '84958.csv', '85028.csv', '85008.csv']);
  });

  it('App「關於」頁標示的座標資料有這裡換座標用的資料集（門牌、觀光景點），兩份相鄰', () => {
    // 換出來的座標公開在地圖與場地頁，出處標在「關於」頁（src/constants/attribution.ts）；這裡改了資料集，那邊要一起改。
    // 其他縣市的門牌檔與公廁資料、整份清單不多不少，由 scripts/data/national/__tests__/counties.test.ts 比對
    expect(DATASETS.tourist_spots.role).toContain('座標');
    const at = COORDINATE_SOURCE_DATASETS.findIndex(
      (d) => d.publisher === DOORPLATE_DATASET.publisher && d.title === DOORPLATE_DATASET.title,
    );
    expect(at).toBeGreaterThanOrEqual(0);
    expect(COORDINATE_SOURCE_DATASETS.slice(at, at + 2)).toEqual([
      { publisher: DOORPLATE_DATASET.publisher, title: DOORPLATE_DATASET.title },
      { publisher: DATASETS.tourist_spots.publisher, title: DATASETS.tourist_spots.title },
    ]);
  });

  it('App 的「核對過的資料集」清單＝會變成匯入檔的資料集（不多不少、內容相同）', () => {
    const used = new Map(build.files.map((f) => [f.dataset.key, f.dataset]));
    const byUrl = (x: { url: string }, y: { url: string }) => x.url.localeCompare(y.url);
    expect(
      [...used.values()].map(({ title, publisher, url }) => ({ title, publisher, url })).sort(byUrl),
    ).toEqual([...KNOWN_OPEN_DATASETS].sort(byUrl));
  });

  it('場地 CSV 讓 App 的匯入檢查全部通過，內容照我們給的', () => {
    for (const f of build.files.filter((x) => x.kind === 'venues')) {
      const plan = prepareVenueImport(decodeLikeApp(toCsvFile(f.rows)));
      expect(plan.ok).toBe(true);
      if (!plan.ok) continue;
      expect(plan.plan.issues).toEqual([]);
      expect(plan.plan.rows).toHaveLength(f.rows.length - 1);
    }
    const plan = prepareVenueImport(decodeLikeApp(toCsvFile(build.files[0]!.rows)));
    const daxin = plan.ok ? plan.plan.rows.find((r) => r.raw.name === '大新市場') : undefined;
    expect(daxin?.raw).toMatchObject({
      venue_kind: 'public_market',
      legal_basis: 'public_market',
      contact_phone: '04-2228-9111 轉 31537',
      address: '臺中市南屯區大墩11街66號',
      lng: 120.652624,
      lat: 24.148917,
    });
  });

  it('時段 CSV（兩份）讓 App 的匯入檢查全部通過', () => {
    for (const f of build.files.filter((x) => x.kind === 'sessions')) {
      const plan = prepareSessionImport(decodeLikeApp(toCsvFile(f.rows)), TODAY);
      expect(plan.ok).toBe(true);
      if (plan.ok) expect(plan.plan.issues).toEqual([]);
    }
  });

  it('手動清單有新增場地要填的欄位與原因', () => {
    expect(build.manualRows[0]).toContain('為什麼要手動');
    expect(build.manualRows[1]).toEqual(expect.arrayContaining(['華美市集攤販集中區', '市集場地', '攤販集中區', '西屯區']));
    expect(build.manualRows[1]?.join()).toContain('沒有門牌號碼');
  });
});

describe('估計的位置（門牌對不到時；ADR-0014 補充二十四）', () => {
  const COS = Math.cos((24.15 * Math.PI) / 180);
  /** 從原點往東 x 公尺、往北 y 公尺（測試用的平面近似；距離一律用 drafts 的 distanceM 量） */
  const at = (x: number, y: number) => ({ lng: 120.6 + x / (111_320 * COS), lat: 24.15 + y / 110_574 });
  /** 門牌檔的鄉鎮市區代碼（東區＝6600200） */
  const dp = (district: string) => `66${String((TAICHUNG_DISTRICTS as readonly string[]).indexOf(district) + 1).padStart(3, '0')}00`;
  /** 估計用的門牌檔一列 */
  function row(
    district: string,
    street: string,
    no: string,
    p: { lng: number; lat: number },
    o: { village?: string; area?: string; lane?: string; alley?: string } = {},
  ): string {
    return ['66', dp(district), o.village ?? '某里', '001', street, o.area ?? '', o.lane ?? '', o.alley ?? '', no, '0', '0', String(p.lng), String(p.lat)].join(',');
  }
  const planOf = (address: string): EstimatePlan => {
    const p = estimatePlan(address);
    if (!p) throw new Error(`看不出估計的方式：${address}`);
    return p;
  };
  function collect(plans: readonly EstimatePlan[], lines: readonly string[]): EstimateScan {
    const c = createEstimateCollector(estimateTargets(plans));
    for (const line of [DOORPLATE_HEADER, ...lines]) if (!c.consume(line)) break;
    return c.result();
  }
  /** 照地址估計（地址→計畫→只收這個計畫要的門牌→估計） */
  function estimateOf(address: string, lines: readonly string[]) {
    const plan = planOf(address);
    return estimateFromPlan(plan, collect([plan], lines));
  }
  const near = (p: { lng: number; lat: number }, q: { lng: number; lat: number }) => distanceM(p, q) < 1;
  // 寧漢街（南北向）和漢口路二段（東西向）在 (12.5, 200) 附近交叉：最近的一對是 6號和 3號（相距 25 公尺）
  const crossing = [
    row('西屯區', '寧漢街', '2號', at(5, 100)),
    row('西屯區', '寧漢街', '4號', at(5, 150)),
    row('西屯區', '寧漢街', '6號', at(5, 190)),
    row('西屯區', '漢口路二段', '1號', at(-60, 210)),
    row('西屯區', '漢口路二段', '3號', at(20, 210)),
    row('西屯區', '漢口路二段', '5號', at(100, 210)),
  ];

  describe('地址 → 估計的方式', () => {
    it.each([
      ['臺中市東區復興路五段與自由一街口', { kind: 'intersection', a: { label: '復興路五段' }, b: { label: '自由一街' } }],
      [
        '臺中市南區民意街(和平街至信義南街段)',
        { kind: 'segment', on: { label: '民意街' }, from: { label: '和平街' }, to: { label: '信義南街' } },
      ],
      ['臺中市西屯區寧漢街 (漢口路二段旁)', { kind: 'intersection', a: { label: '寧漢街' }, b: { label: '漢口路二段' } }],
      ['臺中市北屯區敦富路、敦富一街口', { kind: 'intersection', a: { label: '敦富路' }, b: { label: '敦富一街' } }],
      [
        '臺中市沙鹿區星輝路、中山路田尾巷口',
        { kind: 'intersection', b: { label: '中山路田尾巷', parts: { street: '中山路', area: '田尾巷' } } },
      ],
      [
        '臺中市南屯區春社里忠勇路23之12號',
        { kind: 'numbered', street: { label: '忠勇路', parts: { street: '忠勇路', number: '23之12' } }, village: '春社里' },
      ],
      [
        '臺中市大肚區沙田路一段428巷12號',
        { kind: 'numbered', street: { label: '沙田路一段428巷', parts: { street: '沙田路1段', lane: '428', number: '12' } } },
      ],
      // 同一條路的兩個號碼：頓號後面是數字就不拆開，顯示的路名也不帶號碼
      ['臺中市西區某路124、125號', { kind: 'numbered', street: { label: '某路', parts: { number: '124' } } }],
      // 括號裡是地標（不是路、也不是 A 至 B 段）：不用
      ['臺中市和平區中正路(梨山賓館前)', { kind: 'street', street: { label: '中正路' } }],
      ['臺中市北屯區昌平路二段金谷巷', { kind: 'street', street: { parts: { street: '昌平路2段', area: '金谷巷' } } }],
      ['臺中市大甲區孟春里中山段467地號', { kind: 'village', district: '大甲區', village: '孟春里' }],
      // 「大里路」的「里」後面是「路」：不是里名
      ['臺中市大里區大里路100號', { kind: 'numbered', street: { parts: { street: '大里路', number: '100' } }, village: null }],
    ])('%s', (address, expected) => {
      expect(estimatePlan(address)).toMatchObject(expected);
    });

    it('不知道是哪一區、看不出路名也看不出里名：null（只能手動新增）', () => {
      expect(estimatePlan('寧漢街')).toBeNull();
      expect(estimatePlan('寧漢街', '西屯區')).toMatchObject({ kind: 'street', street: { parts: { district: '西屯區' } } });
      expect(estimatePlan('臺中市西屯區')).toBeNull();
      expect(estimatePlan('臺中市西屯區明道中學旁')).toBeNull();
    });
  });

  describe('第二次讀門牌檔', () => {
    it('只記要的路、要的里（別區的同名路不算）；有名字的巷記在「巷」欄也讀得到；沒有號碼的不算路上的門牌', () => {
      const lane = planOf('臺中市北屯區昌平路二段金谷巷');
      const village = planOf('臺中市大甲區孟春里中山段467地號');
      const scan = collect(
        [lane, village],
        [
          row('北屯區', '昌平路二段', '5號', at(0, 0), { lane: '金谷巷' }),
          row('北屯區', '昌平路二段', '７號', at(10, 0)),
          row('北屯區', '昌平路二段', '', at(20, 0)),
          row('北屯區', '北平路四段', '1號', at(0, 0)),
          row('東區', '昌平路二段', '1號', at(0, 0)),
          row('北屯區', '昌平路二段', '9號', { lng: Number.NaN, lat: 24.15 }),
          row('大甲區', '中山路', '3號', at(0, 500), { village: '孟春里' }),
          row('大甲區', '中山路', '', at(0, 600), { village: '孟春里' }),
          row('大甲區', '中山路', '5號', at(0, 700), { village: '日南里' }),
          '',
        ],
      );
      expect(scan.rows).toBe(9);
      expect([...scan.streets.keys()]).toEqual(['北屯區|昌平路2段']);
      // 「巷」欄的金谷巷換成地區（和地址 parseAddress 的拆法一樣）
      expect(scan.streets.get('北屯區|昌平路2段')?.map((p) => [p.area, p.lane, p.number])).toEqual([
        ['金谷巷', '', '5'],
        ['', '', '7'],
      ]);
      expect([...scan.villages.keys()]).toEqual(['大甲區|孟春里']);
      expect(scan.villages.get('大甲區|孟春里')).toHaveLength(2);
      expect(scan).toMatchObject({ noVillageColumn: false, headerProblem: null });
    });

    it('門牌檔少了欄位：說少了哪幾欄、不再讀；沒有「村里」欄照樣估計路（只是不能用里）', () => {
      const broken = createEstimateCollector({ streets: new Set(['東區|建成路']), villages: new Set() });
      expect(broken.consume('省市縣市代碼,鄉鎮市區代碼,街、路段,號,WGS84經度,WGS84緯度')).toBe(false);
      expect(broken.result().headerProblem).toBe('門牌檔找不到這些欄位：地區、巷、弄（可能是臺中市改了格式，請看第一列）');
      expect(broken.consume(row('東區', '建成路', '500號', at(0, 0)))).toBe(false);

      const noVillage = createEstimateCollector({ streets: new Set(['東區|建成路']), villages: new Set(['東區|泉源里']) });
      noVillage.consume(DOORPLATE_HEADER.replace('村里,', ''));
      noVillage.consume(['66', dp('東區'), '001', '建成路', '', '', '', '500號', '0', '0', '120.69', '24.13'].join(','));
      expect(noVillage.result()).toMatchObject({ noVillageColumn: true, rows: 1, headerProblem: null });
      expect(noVillage.result().streets.get('東區|建成路')).toHaveLength(1);
      expect(noVillage.result().villages.size).toBe(0);
    });

    it('第一次比對已經有座標的場地不收：都有座標就是空的（命令列不用再讀一次）', () => {
      const merged = mergeVenues({
        ...EMPTY_INPUT,
        publicMarkets: [
          { name: '建國市場', district: '東區', address: '臺中市東區建成路500號', phone: '' },
          { name: '華美市場', district: '西屯區', address: '臺中市西屯區寧漢街(漢口路二段旁)', phone: '' },
        ],
      });
      const scan = scanOf(doorplateTargets(merged.venues), [DOORPLATE_HEADER, plate('6600200', '建成路', '５００號', 120.69, 24.13)]);
      expect(estimateTargetsFor(merged.venues, scan)).toEqual({
        streets: new Set(['西屯區|寧漢街', '西屯區|漢口路2段']),
        villages: new Set(),
      });
      const onlyLocated = mergeVenues({
        ...EMPTY_INPUT,
        publicMarkets: [{ name: '建國市場', district: '東區', address: '臺中市東區建成路500號', phone: '' }],
      });
      const t = estimateTargetsFor(onlyLocated.venues, scan);
      expect(t.streets.size + t.villages.size).toBe(0);
    });
  });

  describe('估計（由準到粗）', () => {
    // 測試路：雙號在北邊（y=10），單號在南邊（y=-10）
    const street = [
      row('東區', '測試路', '2號', at(0, 10)),
      row('東區', '測試路', '3號', at(20, -10)),
      row('東區', '測試路', '6號', at(40, 10)),
      row('東區', '測試路', '8號', at(62, 10)),
      row('東區', '測試路', '10號', at(80, 10)),
    ];

    it('附近的門牌：同一邊前後兩個照號碼內插，誤差＝兩點距離的一半（至少 30 公尺）；不用對面的單號', () => {
      const e = estimateOf('臺中市東區測試路4號', street);
      expect(e).toMatchObject({ method: 'neighbor', errorM: 30, basis: '門牌資料沒有測試路4號；用同一邊的 2號、6號 估計' });
      expect(near(e!, at(20, 10))).toBe(true);
    });

    it('只有一邊：用號碼最近的那一個，誤差照那一邊的門牌間距推算', () => {
      // 10號和 8號差 18 公尺＝每號 9 公尺；14號離 10號 4 號＝36 公尺，加門牌點不在路上的 30 公尺＝66，進位到 70
      const e = estimateOf('臺中市東區測試路14號', street);
      expect(e).toMatchObject({ method: 'neighbor', errorM: 70, basis: '門牌資料沒有測試路14號；用同一邊的 10號 估計' });
      expect(near(e!, at(80, 10))).toBe(true);
    });

    it(`前後兩個相距超過 ${MAX_NEIGHBOR_SPAN_M} 公尺不內插；號碼差超過 ${MAX_NEIGHBOR_NUMBER_GAP} 號不算附近（改用整條路）`, () => {
      const long = [row('東區', '長路', '2號', at(0, 0)), row('東區', '長路', '40號', at(1000, 0))];
      const e = estimateOf('臺中市東區長路20號', long);
      expect(e).toMatchObject({ method: 'neighbor', errorM: 210, basis: '門牌資料沒有長路20號；用同一邊的 2號 估計' });
      expect(near(e!, at(0, 0))).toBe(true);
      expect(estimateOf('臺中市東區測試路200號', street)?.method).toBe('street');
    });

    it('「之」號：用同一個主號的其他之號（巷子裡的之號離主號可能很遠）', () => {
      const e = estimateOf('臺中市南屯區忠勇路23之12號', [
        row('南屯區', '忠勇路', '23號', at(0, 0)),
        row('南屯區', '忠勇路', '23之9號', at(100, 50)),
        row('南屯區', '忠勇路', '23之15號', at(100, 100)),
      ]);
      expect(e).toMatchObject({ method: 'neighbor', errorM: 30, basis: '門牌資料沒有忠勇路23之12號；用同一個主號的 23之9號、23之15號 估計' });
      expect(near(e!, at(100, 75))).toBe(true);
    });

    it('巷子裡：只用同一條巷的門牌；巷子裡沒有門牌就用巷口（誤差加 200 公尺）', () => {
      const mainStreet = [
        row('大肚區', '沙田路一段', '426號', at(-10, 0)),
        row('大肚區', '沙田路一段', '428號', at(0, 0)),
        row('大肚區', '沙田路一段', '10號', at(500, 0)),
        row('大肚區', '沙田路一段', '14號', at(540, 0)),
      ];
      const entrance = estimateOf('臺中市大肚區沙田路一段428巷12號', mainStreet);
      expect(entrance).toMatchObject({ method: 'lane_entrance', errorM: 200, basis: '428巷裡沒有可以用的門牌；用巷口（428號）估計' });
      expect(near(entrance!, at(0, 0))).toBe(true);

      const inLane = estimateOf('臺中市大肚區沙田路一段428巷12號', [
        ...mainStreet,
        row('大肚區', '沙田路一段', '10號', at(0, 50), { lane: '428巷' }),
        row('大肚區', '沙田路一段', '14號', at(0, 90), { lane: '４２８巷' }),
      ]);
      expect(inLane).toMatchObject({ method: 'neighbor', errorM: 30, basis: '門牌資料沒有沙田路一段428巷12號；用同一邊的 10號、14號 估計' });
      expect(near(inLane!, at(0, 70))).toBe(true);
    });

    it('有名字的巷：門牌檔記在「巷」欄（金谷巷）或「地區」欄（福上巷）都只用那條巷的門牌', () => {
      const far = [row('北屯區', '昌平路二段', '1號', at(3000, 0)), row('北屯區', '昌平路二段', '3號', at(3100, 0))];
      const inLaneColumn = estimateOf('臺中市北屯區昌平路二段金谷巷', [
        ...far,
        row('北屯區', '昌平路二段', '1號', at(0, 0), { lane: '金谷巷' }),
        row('北屯區', '昌平路二段', '2號', at(0, 45), { lane: '金谷巷' }),
        row('北屯區', '昌平路二段', '3號', at(0, 90), { lane: '金谷巷' }),
      ]);
      expect(inLaneColumn).toMatchObject({
        method: 'street',
        errorM: 50,
        basis: '只知道在昌平路二段金谷巷：用這條路 3 個門牌的中間估計（95% 的門牌在 45 公尺 內）',
      });
      expect(near(inLaneColumn!, at(0, 45))).toBe(true);

      const inAreaColumn = estimateOf('臺中市北屯區昌平路二段福上巷', [
        ...far,
        row('北屯區', '昌平路二段', '1號', at(0, 0), { area: '福上巷' }),
        row('北屯區', '昌平路二段', '2號', at(0, 45), { area: '福上巷' }),
        row('北屯區', '昌平路二段', '3號', at(0, 90), { area: '福上巷' }),
      ]);
      expect(inAreaColumn).toMatchObject({ method: 'street', errorM: 50 });
      expect(near(inAreaColumn!, at(0, 45))).toBe(true);
    });

    it('路口：兩條路彼此最近的一對門牌的中點；誤差＝那一對距離的一半＋30 公尺', () => {
      const e = estimateOf('臺中市西屯區寧漢街(漢口路二段旁)', crossing);
      const gap = distanceM(at(5, 190), at(20, 210));
      expect(e).toMatchObject({
        method: 'intersection',
        errorM: errorMeters(gap / 2 + 30),
        basis: `寧漢街和漢口路二段的路口：兩條路最近的兩個門牌相距 ${Math.round(gap)} 公尺，用中間點`,
      });
      expect(near(e!, at(12.5, 200))).toBe(true);
    });

    it(`路口附近沒有門牌（最近的一對超過 ${MAX_INTERSECTION_GAP_M} 公尺）：不用路口，退到整條路`, () => {
      const farCrossing = [...crossing.slice(0, 3), row('西屯區', '漢口路二段', '1號', at(0, 400))];
      expect(estimateOf('臺中市西屯區寧漢街(漢口路二段旁)', farCrossing)).toMatchObject({ method: 'street', basis: expect.stringContaining('只知道在寧漢街') });
      // 第一條路沒有門牌：用第二條路
      expect(estimateOf('臺中市西屯區寧漢街(漢口路二段旁)', crossing.slice(3))).toMatchObject({
        method: 'street',
        basis: expect.stringContaining('只知道在漢口路二段'),
      });
    });

    it('路段：兩個路口的中點；只對到一個路口就用那個路口', () => {
      const lines = [
        row('南區', '民意街', '1號', at(5, 8)),
        row('南區', '民意街', '3號', at(100, 8)),
        row('南區', '民意街', '5號', at(195, 8)),
        row('南區', '和平街', '2號', at(-8, 20)),
        row('南區', '信義南街', '2號', at(208, 20)),
      ];
      const e = estimateOf('臺中市南區民意街(和平街至信義南街段)', lines);
      const x = { lng: (at(5, 8).lng + at(-8, 20).lng) / 2, lat: (at(5, 8).lat + at(-8, 20).lat) / 2 };
      const y = { lng: (at(195, 8).lng + at(208, 20).lng) / 2, lat: (at(195, 8).lat + at(208, 20).lat) / 2 };
      const gap = Math.max(distanceM(at(5, 8), at(-8, 20)), distanceM(at(195, 8), at(208, 20)));
      expect(e).toMatchObject({
        method: 'segment',
        errorM: errorMeters(distanceM(x, y) / 2 + gap / 2 + 30),
        basis: expect.stringContaining('民意街在和平街和信義南街兩個路口之間'),
      });
      expect(near(e!, { lng: (x.lng + y.lng) / 2, lat: (x.lat + y.lat) / 2 })).toBe(true);
      expect(estimateOf('臺中市南區民意街(和平街至信義南街段)', lines.slice(0, 4))?.method).toBe('intersection');
    });

    it('里：整個里的門牌裡最靠近中心的那一個（不用平均點），誤差＝95% 的門牌離它多遠', () => {
      const e = estimateOf('臺中市大甲區孟春里中山段467地號', [
        row('大甲區', '中山路', '1號', at(0, 0), { village: '孟春里' }),
        row('大甲區', '中山路', '3號', at(100, 0), { village: '孟春里' }),
        row('大甲區', '中山路', '5號', at(0, 100), { village: '孟春里' }),
        row('大甲區', '中山路', '7號', at(100, 100), { village: '孟春里' }),
        row('大甲區', '中山路', '9號', at(50, 50), { village: '孟春里' }),
        row('大甲區', '中山路', '2號', at(5000, 5000), { village: '日南里' }),
      ]);
      expect(e).toMatchObject({ method: 'village', errorM: 80, basis: '只知道在孟春里：用這個里 5 個門牌的中間估計（95% 的門牌在 71 公尺 內）' });
      expect(near(e!, at(50, 50))).toBe(true);
    });

    it('路上沒有門牌但寫了里：用里；什麼都沒有：null（只能手動新增）', () => {
      const village = [row('南屯區', '其他路', '1號', at(0, 0), { village: '春社里' })];
      expect(estimateOf('臺中市南屯區春社里忠勇路23之12號', village)?.method).toBe('village');
      expect(estimateOf('臺中市南屯區春社里忠勇路23之12號', [])).toBeNull();
      expect(estimateOf('臺中市東區測試路4號', [row('東區', '別的路', '4號', at(0, 0))])).toBeNull();
    });

    it(`誤差：無條件進位到 10 公尺、至少 30 公尺、最多 ${ESTIMATE_ERROR_MAX_M} 公尺（App 與伺服器的上限）`, () => {
      expect([errorMeters(0), errorMeters(31), errorMeters(40), errorMeters(10 ** 9)]).toEqual([30, 40, 40, ESTIMATE_ERROR_MAX_M]);
      expect(ESTIMATE_ERROR_MAX_M).toBe(APP_ESTIMATE_ERROR_MAX_M);
    });

    it(`場地有好幾個地址：用誤差最小的；誤差超過 ${COARSE_ESTIMATE_M} 公尺標「只知道大概在哪一帶」`, () => {
      const merged = mergeVenues({
        ...EMPTY_INPUT,
        publicMarkets: [{ name: '春社市場', district: '南屯區', address: '臺中市南屯區春社里某路1號', phone: '' }],
        commissioned: [{ name: '春社市場', district: '南屯區', address: '臺中市南屯區春社里忠勇路23之12號', leaseEnd: '111/7/31' }],
      });
      const v = merged.venues[0]!;
      expect(v.addresses).toHaveLength(2);
      const plans = v.addresses.map((a) => planOf(a.text));
      const lines = [
        row('南屯區', '忠勇路', '23之9號', at(100, 50), { village: '春社里' }),
        row('南屯區', '忠勇路', '23之15號', at(100, 100), { village: '春社里' }),
        row('南屯區', '其他路', '1號', at(3000, 0), { village: '春社里' }),
      ];
      const best = estimateVenue(v, collect(plans, lines));
      expect(best).toMatchObject({ method: 'neighbor', errorM: 30, coarse: false, address: { source: 'commissioned' } });
      // 只剩里可以用（三個門牌分散好幾公里）：誤差很大，標出來
      const coarse = estimateVenue(v, collect(plans, lines.slice(2).concat(row('南屯區', '其他路', '3號', at(0, 3000), { village: '春社里' }))));
      expect(coarse?.method).toBe('village');
      expect(coarse?.coarse).toBe(true);
      expect(coarse!.errorM).toBeGreaterThan(COARSE_ESTIMATE_M);
    });

    it('觀光景點的座標：只當估計位置（旱溪夜市的差 241 公尺，以前直接當確切位置），而且先用它、不用門牌估的路口', () => {
      const v = mergeVenues({
        ...EMPTY_INPUT,
        awards: [award({ name: '旱溪夜市攤販集中區', district: '東區', nature: '夜市', address: '臺中市東區旱溪東路一段(振興路口)' })],
        touristSpots: [{ name: '旱溪觀光夜市', district: '東區', ...at(0, 0) }],
      }).venues[0]!;
      expect(v.tourist).not.toBeNull();
      // 路口兩側都有門牌、估得出來；但路口常在場地的另一頭（旱溪夜市差 342 公尺），寫的誤差小不代表比較準
      const scan = collect(
        v.addresses.map((a) => planOf(a.text)),
        [row('東區', '旱溪東路一段', '1號', at(0, 200)), row('東區', '振興路', '100號', at(20, 200))],
      );
      expect(estimateVenue({ ...v, tourist: null }, scan)?.method).toBe('intersection');
      expect(estimateVenue(v, scan)).toEqual({
        ...at(0, 0),
        method: 'tourist_spot',
        errorM: DATASET_COORD_ERROR_M,
        basis: '觀光景點資料的座標',
        address: v.addresses[0],
        coarse: false,
      });
    });
  });

  describe('輸出：估計位置的場地另外一個資料夾，App 匯入成「位置要確認」', () => {
    const merged = mergeVenues({
      ...EMPTY_INPUT,
      publicMarkets: [{ name: '建國市場', district: '東區', address: '臺中市東區建成路500號', phone: '' }],
      awards: [
        award({
          name: '華美市集攤販集中區',
          district: '西屯區',
          nature: '黃昏市場',
          address: '臺中市西屯區寧漢街 (漢口路二段旁)',
          hours: '14:30 - 19:30',
          days: '每日營業 (黃昏市場)',
        }),
        award({
          name: '日南觀光夜市攤販集中區',
          district: '大甲區',
          nature: '夜市',
          address: '臺中市大甲區孟春里中山段467地號',
          hours: '17:00 - 23:00',
          days: '週二、五營業',
        }),
        award({ name: '無門牌市集攤販集中區', district: '西屯區', nature: '夜市', address: '臺中市西屯區無門牌街', hours: '17:00 - 23:00', days: '週六營業' }),
      ],
    });
    const scan = scanOf(doorplateTargets(merged.venues), [DOORPLATE_HEADER, plate('6600200', '建成路', '５００號', 120.695437, 24.134452)]);
    const targets = estimateTargetsFor(merged.venues, scan);
    const c = createEstimateCollector(targets);
    for (const line of [
      DOORPLATE_HEADER,
      ...crossing,
      row('大甲區', '中山路', '1號', at(0, 0), { village: '孟春里' }),
      row('大甲區', '中山路', '3號', at(2000, 0), { village: '孟春里' }),
      row('大甲區', '中山路', '5號', at(0, 2000), { village: '孟春里' }),
    ]) {
      c.consume(line);
    }
    const build = buildDrafts(merged, scan, c.result());
    const byName = (n: string) => [...build.reviews, ...build.estimated, ...build.manual].find((r) => r.venue.name === n);
    const estimatedFiles = build.files.filter((f) => f.group === 'estimated');

    it('三群場地各自的資料夾（編號＝匯入順序）；1、2 不受影響', () => {
      expect(build.files.map((f) => [f.folder, f.fileName, f.kind, f.group, f.rows.length - 1])).toEqual([
        [DRAFT_FOLDERS.venues, `${DATASETS.public_markets.title}.csv`, 'venues', 'located', 1],
        [DRAFT_FOLDERS.estimatedVenues, `${DATASETS.awards.title}.csv`, 'venues', 'estimated', 2],
        [DRAFT_FOLDERS.estimatedSessions, `${DATASETS.awards.title}.csv`, 'sessions', 'estimated', 2],
        [DRAFT_FOLDERS.manualSessions, `${DATASETS.awards.title}.csv`, 'sessions', 'manual', 1],
      ]);
      expect(Object.values(DRAFT_FOLDERS)).toEqual([
        '1 場地',
        '2 營業時段',
        '3 估計位置的場地',
        '4 估計位置場地的營業時段',
        '5 手動新增場地之後的營業時段',
      ]);
      expect(build.stats).toMatchObject({
        located: 1,
        estimated: 2,
        byEstimateMethod: { intersection: 1, village: 1, neighbor: 0 },
        coarseEstimates: 1,
        manual: 1,
        sessions: 0,
        sessionsForEstimated: 2,
        sessionsForManual: 1,
      });
      expect(build.manualRows.slice(1).map((r) => r[1])).toEqual(['無門牌市集攤販集中區']);
      for (const f of build.files) expect(initialImportSourceForm(f.fileName)).toMatchObject({ title: f.dataset.title });
    });

    it('估計位置的 CSV：標題＝App 的估計經緯度欄（不能有經度、緯度欄），App 的匯入檢查全部通過、每一列都是估計的', () => {
      const labels = VENUE_ESTIMATE_COLUMNS.map((col) => col.label);
      expect([...ESTIMATED_VENUE_CSV_HEADER]).toEqual(
        VENUE_CSV_HEADER.flatMap((h) => (h === '經度' ? labels : h === '緯度' ? [] : [h])),
      );
      expect(estimatedFiles[0]!.rows[0]).toEqual([...ESTIMATED_VENUE_CSV_HEADER]);
      const f = estimatedFiles[0]!;
      const plan = prepareVenueImport(decodeLikeApp(toCsvFile(f.rows)));
      expect(plan.ok).toBe(true);
      if (!plan.ok) return;
      expect(plan.plan.issues).toEqual([]);
      expect(plan.plan.estimatedRows).toBe(2);
      const huamei = byName('華美市集攤販集中區')!.estimate!;
      expect(plan.plan.rows.find((r) => r.raw.name === '華美市集攤販集中區')?.raw).toMatchObject({
        location_estimated: true,
        location_accuracy_m: huamei.errorM,
        lng: Number(coordText(huamei.lng)),
        lat: Number(coordText(huamei.lat)),
      });
      for (const s of build.files.filter((x) => x.kind === 'sessions')) {
        const sp = prepareSessionImport(decodeLikeApp(toCsvFile(s.rows)), TODAY);
        expect(sp.ok).toBe(true);
        if (sp.ok) expect(sp.plan.issues).toEqual([]);
      }
    });

    it('舊版 App（不認得估計經緯度欄）整份拒收：不會把估計的位置當成確切的位置匯入', () => {
      const old = mapHeader(estimatedFiles[0]!.rows[0]!, VENUE_IMPORT_COLUMNS);
      expect(old.index.lng).toBeUndefined();
      expect(old.index.lat).toBeUndefined();
    });

    it('要看的地方：怎麼確認位置；誤差很大的要求一定要改位置', () => {
      const huamei = byName('華美市集攤販集中區')!;
      expect(huamei.locateLabel).toBe('估計的位置（用路口）');
      expect(huamei.flags.join()).toContain('位置是用門牌資料估計的：匯入後標「位置要確認」，確認之前不能發佈');
      expect(huamei.flags.join()).not.toContain('估計的範圍很大');
      const rinan = byName('日南觀光夜市攤販集中區')!;
      expect(rinan.estimate?.coarse).toBe(true);
      expect(rinan.flags.join()).toContain('估計的範圍很大');
      expect(byName('無門牌市集攤販集中區')!.flags.join()).toContain('請在 App 用「新增場地」在地圖上釘點');
    });

    it('審核頁：估計位置的步驟與卡片（怎麼估的、誤差、看位置與搜尋按鈕），誤差很大的列在摘要', () => {
      const html = renderReviewHtml(build, META);
      const est = byName('華美市集攤販集中區')!.estimate!;
      expect(html).toContain(`${DRAFT_FOLDERS.estimatedVenues}／${DATASETS.awards.title}.csv`);
      expect(html).toContain(`${DRAFT_FOLDERS.estimatedSessions}／${DATASETS.awards.title}.csv`);
      expect(html).toContain('門牌對不到、位置是估計的：2 個（用路口 1、整個里的中間 1）');
      expect(html).toContain(`其中 1 個只知道大概在哪一帶（誤差超過 ${COARSE_ESTIMATE_M} 公尺）`);
      expect(html).toContain(`href="#${byName('日南觀光夜市攤販集中區')!.venue.id}"`);
      expect(html).toContain('「看位置要確認的場地」');
      expect(html).toContain('已經照之前的審核清單匯入過「1 場地」的話');
      expect(html).toContain(escapeHtml(est.basis));
      expect(html).toContain(escapeHtml(appleMapsPinUrl(est.lat, est.lng, '華美市集攤販集中區')));
      expect(html).toContain(escapeHtml(appleMapsSearchUrl('臺中市西屯區 華美市集攤販集中區')));
      expect(html).toContain('要手動新增的場地（1 個）');
      // 分享地點拷貝到的可能是沒有座標的短網址，貼上會失敗：審核頁只教在地圖上點
      expect(html).not.toContain('分享');
    });

    it('匯入前的檢查一個檔案做一次：寫那個檔案的列數，不寫全部估計位置的場地數', () => {
      expect(renderReviewHtml(build, META)).toContain('匯入前的檢查會寫「2 列的位置是估計的」，這是正常的');
      const first = estimatedFiles.find((f) => f.kind === 'venues')!;
      const smaller = { ...first, fileName: `${DATASETS.public_markets.title}.csv`, rows: first.rows.slice(0, 2) };
      const html = renderReviewHtml({ ...build, files: [smaller, ...build.files] }, META);
      expect(html).toContain('匯入前的檢查會寫「1 列的位置是估計的」這類提醒（數字和檔名後面的場地數一樣）');
      expect(html).not.toContain(`「${build.stats.estimated} 列的位置是估計的」`);
    });
  });
});

describe('座標文字', () => {
  it('最多 6 位小數、不補零（3 位小數的座標要讓 App 提醒確認位置）', () => {
    expect(coordText(120.678601565596)).toBe('120.678602');
    expect(coordText(24.14429)).toBe('24.14429');
    expect(coordText(24.143)).toBe('24.143');
    expect(coordText(121)).toBe('121');
  });
});

describe('CSV 讀寫', () => {
  it('寫法和 App 的 toCsvText 一樣（只多一個 BOM）：防公式注入、逗號與引號', () => {
    const rows = [['名稱', '備註'], ['=SUM(A1)', '有,逗號'], ['他說"好"', '+886']];
    expect(toCsvFile(rows)).toBe('﻿' + toCsvText(rows));
  });

  it('讀：BOM、引號裡的逗號與換行、兩個雙引號、空白列', () => {
    expect(parseCsvText('﻿a,b\r\n"1,2","x\ny"\r\n\r\n"say ""hi""",3')).toEqual([
      ['a', 'b'],
      ['1,2', 'x\ny'],
      ['say "hi"', '3'],
    ]);
  });
});

describe('審核頁', () => {
  it('開放資料的文字一律跳脫；不載入外部程式；不讓搜尋引擎收錄', () => {
    const merged = mergeVenues({
      ...EMPTY_INPUT,
      publicMarkets: [{ name: '<script>alert(1)</script>市場', district: '東區', address: '臺中市東區建成路500號', phone: '' }],
    });
    const html = renderReviewHtml(buildDrafts(merged, { exact: new Map(), base: new Map() }, noEstimates()), META);
    expect(html).not.toContain('<script');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('<meta name="robots" content="noindex, nofollow">');
    expect(html).not.toMatch(/<link|<img|<iframe|src=/);
  });

  it('跳脫與 Apple 地圖連結', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
    expect(appleMapsPinUrl(24.1, 120.6, '建國市場')).toBe(
      `https://maps.apple.com/?ll=24.100000,120.600000&q=${encodeURIComponent('建國市場')}`,
    );
    expect(appleMapsSearchUrl('臺中市東區建成路500號 & 1')).toBe(
      `https://maps.apple.com/?q=${encodeURIComponent('臺中市東區建成路500號 & 1')}`,
    );
  });
});

describe('其他縣市（全國轉檔 scripts/data/national 共用）', () => {
  const TAIPEI: AddressRegion = { county: '臺北市', countyPrefixes: ['臺北市'], districts: ['中正區', '大同區', '中山區', '士林區'] };
  const YUNLIN: AddressRegion = { county: '雲林縣', countyPrefixes: ['雲林縣'], districts: ['斗六市', '臺西鄉', '西螺鎮'] };

  it('地址的縣市、鄉鎮市區照指定的縣市認（台／臺都可以）；臺中的預設不受影響', () => {
    expect(parseAddress('台北市士林區基河北路101號', null, TAIPEI)).toMatchObject({
      district: '士林區',
      street: '基河北路',
      number: '101',
    });
    // 「中山北路」不是「中山區」開頭：地址沒寫區就用欄位上的區
    expect(parseAddress('臺北市中山北路2段10號', '中山', TAIPEI)).toMatchObject({ district: '中山區', street: '中山北路2段' });
    // 比對用的鍵：國字數字換成阿拉伯數字（門牌檔也一樣換）
    expect(parseAddress('雲林縣台西鄉五港路100號', null, YUNLIN)).toMatchObject({ district: '臺西鄉', street: '5港路' });
    expect(parseAddress('臺北市士林區基河北路101號')?.district).toBeNull();
    expect(parseDistrict('西螺', YUNLIN)).toBe('西螺鎮');
    expect(parseDistrict('雲林縣斗六市', YUNLIN)).toBe('斗六市');
    expect(parseDistrict('西屯', YUNLIN)).toBeNull();
    expect(cleanAddress('台西鄉五港路１００號', null, YUNLIN)).toBe('雲林縣臺西鄉五港路100號');
    expect(cleanAddress('基河北路101號', '士林區', TAIPEI)).toBe('臺北市士林區基河北路101號');
    expect(estimatePlan('臺北市大同區(民生西路至南京西路)寧夏路', null, TAIPEI)).toMatchObject({
      kind: 'segment',
      on: { parts: { district: '大同區', street: '寧夏路' } },
    });
  });

  it('鄉的「村」和「里」一樣：有路名時拿掉、只有村名時用整個村估計', () => {
    const MIAOLI: AddressRegion = { county: '苗栗縣', countyPrefixes: ['苗栗縣'], districts: ['三義鄉', '南庄鄉', '苗栗市'] };
    expect(parseAddress('苗栗縣三義鄉廣盛村新生路30號', null, MIAOLI)).toMatchObject({
      district: '三義鄉',
      street: '新生路',
      number: '30',
    });
    expect(cleanAddress('南庄鄉東村4鄰民生街13號', null, MIAOLI)).toBe('苗栗縣南庄鄉民生街13號');
    expect(estimatePlan('苗栗縣三義鄉廣盛村', null, MIAOLI)).toEqual({ kind: 'village', district: '三義鄉', village: '廣盛村' });
    expect(estimatePlan('三義鄉廣盛村新生路30號', null, MIAOLI)).toMatchObject({
      kind: 'numbered',
      street: { parts: { street: '新生路', number: '30' } },
      village: '廣盛村',
    });
    // 「新村路」的「村」後面是路：不是村名
    expect(estimatePlan('苗栗市新村路', null, MIAOLI)).toMatchObject({ kind: 'street', village: null });
  });

  it('TWD97 二度分帶 → 經緯度：和 PostGIS ST_Transform(3826 → 4326) 差不到 1 公分', () => {
    // 本機 PostGIS 3.4 算的：select st_transform(st_setsrid(st_makepoint(x, y), 3826), 4326)
    const cases: [number, number, number, number][] = [
      [306847.96600313165, 2772208.373611303, 121.563440056, 25.05699078],
      [298143.0434, 2767433.7872, 121.476998379, 25.01418795],
      [250000, 2700000, 121, 24.406111416],
      [170000, 2540000, 120.219855729, 22.959401427],
      [352000, 2800000, 122.012986712, 25.305487027],
      [280000, 2420000, 121.290301794, 21.877297536],
      [196000, 2490000, 120.475118637, 22.50891311],
      [320000, 2660000, 121.688237324, 24.043392223],
    ];
    for (const [x, y, lng, lat] of cases) {
      const p = twd97ToWgs84(x, y);
      expect(distanceM(p, { lng, lat })).toBeLessThan(0.01);
    }
  });

  it('TWD97 119 度帶（金門、澎湖）→ 經緯度：和 PostGIS ST_Transform(3825 → 4326) 差不到 1 公分', () => {
    // 本機 PostGIS 3.4 算的：select st_transform(st_setsrid(st_makepoint(x, y), 3825), 4326)
    // 第一個是金門縣門牌檔的第一列（金城鎮北門里中環路 212 巷 1 弄 8 號）；第四個是烏坵
    const cases: [number, number, number, number][] = [
      [181299.849, 2703671.262, 118.322457395, 24.437742168],
      [250000, 2700000, 119, 24.406111416],
      [164543.974, 2673116.61, 118.159038275, 24.161056919],
      [297758.66, 2765150.75, 119.473111086, 24.993588701],
      [310000, 2610000, 119.587885152, 23.592336946],
      [200000, 2620000, 118.509756502, 23.682973568],
    ];
    for (const [x, y, lng, lat] of cases) {
      const p = twd97ToWgs84(x, y, 119);
      expect(distanceM(p, { lng, lat })).toBeLessThan(0.01);
    }
    // 當成 121 度帶算會整批往東偏 2 度經度（落在臺灣海峽），所以門牌設定要寫對帶
    expect(twd97ToWgs84(181299.849, 2703671.262).lng).toBeGreaterThan(120.3);
  });

  it('新北市格式的門牌檔：英文欄名、8 碼區碼、TWD97 座標、有名字的巷記在「巷」欄', () => {
    const format: DoorplateFormat = {
      label: '新北市',
      columns: {
        districtCode: ['areacode'],
        street: ['street、road、section'],
        area: ['area'],
        lane: ['lane'],
        alley: ['alley'],
        number: ['number'],
        lng: ['x_3826'],
        lat: ['y_3826'],
      },
      villageColumns: ['village'],
      crs: 'twd97',
      districtOf: (code) => ({ '65000010': '板橋區', '65000020': '三重區' })[code] ?? null,
    };
    const BANQIAO: AddressRegion = { county: '新北市', countyPrefixes: ['新北市'], districts: ['板橋區', '三重區'] };
    const named = parseAddress('新北市板橋區三民路二段正隆巷46弄1號', null, BANQIAO);
    const plain = parseAddress('新北市三重區重安街70號', null, BANQIAO);
    expect(named).toMatchObject({ area: '正隆巷', lane: '', alley: '46', number: '1' });
    const m = createDoorplateMatcher([named!, plain!], format);
    const lines = [
      '﻿countycode,areacode,village,neighbor,street、road、section,area,lane,alley,number,x_3826,y_3826',
      '65000,65000010,九如里,012,三民路二段,,正隆巷,４６弄,１號,298143.043400,2767433.7872000',
      '65000,65000020,光明里,001,重安街,,,,７０號三樓,298000.5,2771000.25',
      '65000,65000020,光明里,001,重安街,,,,７２號,,',
      '63000,63000010,三民里,002,三民路,,,,９１號,306847.966,2772208.373',
    ];
    for (const line of lines) expect(m.consume(line)).toBe(true);
    const r = m.result();
    expect(r).toMatchObject({ rows: 4, skipped: 2, headerProblem: null });
    const hit = r.exact.get(doorplateKey(named!)!);
    expect(hit && distanceM(hit, { lng: 121.476998379, lat: 25.01418795 })).toBeLessThan(0.01);
    expect(r.exact.has(doorplateKey(plain!)!)).toBe(true);

    const broken = createDoorplateMatcher([], format);
    expect(broken.consume('countycode,areacode,street、road、section')).toBe(false);
    expect(broken.result().headerProblem).toMatch(/^門牌檔找不到這些欄位：area、lane、alley、number、x_3826、y_3826（可能是新北市改了格式/);
  });

  it('估計位置用的第二次讀檔也認得新北市格式（座標換成經緯度、有名字的巷當地區）', () => {
    const format: DoorplateFormat = {
      label: '新北市',
      columns: {
        districtCode: ['areacode'],
        street: ['street、road、section'],
        area: ['area'],
        lane: ['lane'],
        alley: ['alley'],
        number: ['number'],
        lng: ['x_3826'],
        lat: ['y_3826'],
      },
      villageColumns: ['village'],
      crs: 'twd97',
      districtOf: (code) => (code === '65000010' ? '板橋區' : null),
    };
    const c = createEstimateCollector({ streets: new Set(['板橋區|3民路2段']), villages: new Set(['板橋區|9如里']) }, format);
    c.consume('countycode,areacode,village,neighbor,street、road、section,area,lane,alley,number,x_3826,y_3826');
    c.consume('65000,65000010,九如里,012,三民路二段,,正隆巷,４６弄,１號,298143.043400,2767433.7872000');
    const scan = c.result();
    const [p] = scan.streets.get('板橋區|3民路2段') ?? [];
    expect(p).toMatchObject({ area: '正隆巷', lane: '', alley: '46', number: '1' });
    expect(p && distanceM(p, { lng: 121.476998379, lat: 25.01418795 })).toBeLessThan(0.01);
    expect(scan.villages.get('板橋區|9如里')).toHaveLength(1);
  });
});
