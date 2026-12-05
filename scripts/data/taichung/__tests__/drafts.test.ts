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
import { SESSION_IMPORT_TEMPLATE_HEADER, prepareSessionImport } from '@/lib/importSessionCsv';
import { VENUE_IMPORT_TEMPLATE_HEADER, prepareVenueImport } from '@/lib/importVenueCsv';

import {
  DATASETS,
  DOORPLATE_DATASET,
  DRAFT_FOLDERS,
  INPUT_FILES,
  MANUAL_LIST_FILE_NAME,
  MAX_BASE_SPREAD_M,
  SESSION_CSV_HEADER,
  TAICHUNG_DISTRICTS,
  VENUE_CSV_HEADER,
  baseNumber,
  buildDrafts,
  cleanAddress,
  convertSession,
  coordText,
  createDoorplateMatcher,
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
  formatWeekdays,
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
  type AwardVenue,
  type DoorplateScanResult,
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
    const build = buildDrafts(merged, { exact: new Map(), base: new Map() });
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
  const build = buildDrafts(merged, scan, unreadable);
  const review = (n: string) => [...build.reviews, ...build.manual].find((r) => r.venue.name === n);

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
      [DRAFT_FOLDERS.venues, 'venues', 1],
      [DRAFT_FOLDERS.sessions, 'sessions', 1],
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
    expect(fengjia?.located?.method).toBe('tourist_spot');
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
  const build = buildDrafts(merged, scan);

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

  it('座標：門牌完全相符、觀光景點、都沒有＝手動', () => {
    expect(locateVenue(byName('建國市場')!, scan)).toMatchObject({ method: 'doorplate_exact', lng: 120.695437 });
    expect(locateVenue(byName('逢甲觀光夜市攤販集中區')!, scan)).toMatchObject({ method: 'tourist_spot' });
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
    expect(build.files.map((f) => [f.folder, f.fileName, f.kind, f.afterManual, f.rows.length - 1])).toEqual([
      [DRAFT_FOLDERS.venues, `${DATASETS.public_markets.title}.csv`, 'venues', false, 3],
      [DRAFT_FOLDERS.venues, `${DATASETS.awards.title}.csv`, 'venues', false, 1],
      [DRAFT_FOLDERS.venues, `${DATASETS.commissioned.title}.csv`, 'venues', false, 1],
      [DRAFT_FOLDERS.sessions, `${DATASETS.awards.title}.csv`, 'sessions', false, 3],
      [DRAFT_FOLDERS.manualSessions, `${DATASETS.awards.title}.csv`, 'sessions', true, 1],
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

  it('App「關於」頁標示的座標資料＝這裡換座標用的資料集（門牌、觀光景點）', () => {
    // 換出來的座標公開在地圖與場地頁，出處標在「關於」頁（src/constants/attribution.ts）；這裡改了資料集，那邊要一起改
    expect(DATASETS.tourist_spots.role).toContain('座標');
    expect(COORDINATE_SOURCE_DATASETS).toEqual([
      { publisher: DOORPLATE_DATASET.publisher, title: DOORPLATE_DATASET.title },
      { publisher: DATASETS.tourist_spots.publisher, title: DATASETS.tourist_spots.title },
    ]);
  });

  it('App 的「核對過的資料集」清單＝會變成匯入檔的資料集（不多不少、內容相同）', () => {
    const used = new Map(build.files.map((f) => [f.dataset.key, f.dataset]));
    expect(
      [...used.values()].map(({ title, publisher, url }) => ({ title, publisher, url })),
    ).toEqual(KNOWN_OPEN_DATASETS);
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
    const html = renderReviewHtml(buildDrafts(merged, { exact: new Map(), base: new Map() }), META);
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
