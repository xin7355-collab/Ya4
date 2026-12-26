/**
 * 寫入包（scripts/data/bundle/bundle.ts，ADR-0017）的離線測試，加上 repo 裡每一份寫入包（supabase/data/*.json）的檢查。
 *
 * 為什麼重要：寫入包由 GitHub Actions 直接寫進正式資料庫，中間沒有人看預覽。所以這裡要確定
 *   - 寫入包的每一列＝App 讀同一個 CSV 會送出去的列（用 App 自己的 prepareImport 比對，不另抄規則）；
 *   - App 會擋的、會默默丟掉的（不認得的欄位）、不該寫入的（手機號碼、座標不夠準、說不出來源）整包不產生；
 *   - repo 裡的寫入包結構正確、是固定格式（git diff 看得出改了哪一列），而且和伺服器端腳本用同一組規則。
 * 伺服器端（apply-bundles.sql）的實際寫入由 scripts/data/apply-bundles.db-test.sh 在 PostGIS 驗證。
 */
import { describe, expect, it } from '@jest/globals';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { CONTACT_SOURCE_DATASETS, CONTACT_SOURCE_LISTED_ABOVE } from '@/constants/attribution';
import { CLOSURE_REASONS, LEGAL_BASIS, SESSION_TYPE_ORDER, SESSION_TYPES, VENUE_KINDS } from '@/constants/kinds';
import { CITY_MARKET_OFFICES, COUNTY_SWITCHBOARDS, TOWN_OFFICE_PHONES } from '@/constants/localOffices';
import { KNOWN_OPEN_DATASETS } from '@/constants/openDataSources';
import { IMPORT_SOURCE_KINDS, validateImportSource } from '@/lib/adminImport';
import { parseContactPhone } from '@/lib/contactPhone';
import { toCsvText } from '@/lib/csvParse';
import { FEE_PLAN_LIMITS, GOODS_SCOPE_ORDER } from '@/lib/feeInput';
import { FEE_IMPORT_COLUMNS } from '@/lib/importFeeCsv';
import { SESSION_IMPORT_COLUMNS } from '@/lib/importSessionCsv';
import { prepareImport, preparedRows } from '@/lib/importKinds';
import { VENUE_IMPORT_COLUMNS } from '@/lib/importVenueCsv';
import { normalizeZh } from '@/lib/normalizeZh';
import { APPLY_METHOD_LABEL, SELECTION_LABEL, STATUS_PRIORITY } from '@/lib/recruitment';
import { RECRUITMENT_LIMITS, type RecruitmentPayload } from '@/lib/recruitmentInput';

import {
  BUNDLE_FILE_PREFIX,
  BUNDLE_FORMAT,
  BUNDLE_ID_RE,
  BUNDLE_LIMITS,
  type BundleAddress,
  type BundleAlias,
  type BundleClosedVenue,
  type BundleClosureNotice,
  type BundleClosurePeriod,
  type BundleClosureVenue,
  type BundleContact,
  type BundleDescription,
  type BundleDistrict,
  type BundleFeeEnd,
  type BundleInputFile,
  type BundleLegalBasis,
  type BundleLocation,
  type BundleRecruitmentNotice,
  type BundleRecruitmentVenue,
  type BundleSessionRemoval,
  type BundleSpec,
  type BundleStallList,
  type BundleStallListVenue,
  type BundleVenueKind,
  type ClosedSourceKind,
  type ClosedVenueTarget,
  LEGAL_BASIS_RECLASSIFICATIONS,
  LEGAL_BASIS_UNVERIFIED_ONLY,
  SESSION_TYPE_CODES,
  STALL_LIST_KINDS,
  VENUE_KIND_CODES,
  type WriteBundle,
  buildBundle,
  bundleCounts,
  checkAddresses,
  checkAliases,
  checkBundle,
  checkClosedVenues,
  checkClosures,
  checkContacts,
  checkDescriptions,
  checkDistricts,
  checkFeeEnds,
  checkLegalBases,
  checkLocations,
  checkRecruitments,
  checkSessionRemovals,
  checkStallLists,
  checkVenueKinds,
  folderOrder,
  formatBundle,
  sortInputFiles,
} from '../bundle';

const ROOT = resolve(__dirname, '../../../..');
const DATA_DIR = join(ROOT, 'supabase/data');
const TODAY = '2026-12-09';

const VENUE_HEADER = VENUE_IMPORT_COLUMNS.map((c) => c.label);
const SESSION_HEADER = SESSION_IMPORT_COLUMNS.map((c) => c.label);
const GOOD_MARKET = KNOWN_OPEN_DATASETS[1]!; // 臺中市優良市集獲獎名單
const RETAIL_MARKET = KNOWN_OPEN_DATASETS[0]!; // 臺中市公有零售市場地址及聯絡電話

const NIGHT = VENUE_KINDS.night_market.label;
const ZONE = LEGAL_BASIS.vendor_zone.label;

/** 場地 CSV 的一列（欄位順序＝App 範本） */
function venueLine(o: {
  name: string;
  lng?: string;
  lat?: string;
  phone?: string;
  aliases?: string;
}): string[] {
  return [
    o.name,
    NIGHT,
    ZONE,
    '臺中市中區中華路一段',
    '臺中市政府經濟發展局',
    o.phone ?? '04-2222-3333',
    o.lng ?? '120.675660',
    o.lat ?? '24.144290',
    o.aliases ?? '',
    '',
    '',
  ];
}

function csvFile(folder: string, fileName: string, rows: readonly (readonly string[])[]): BundleInputFile {
  return { folder, fileName, bytes: new Uint8Array(Buffer.from(toCsvText(rows), 'utf8')) };
}

function venueFile(lines: readonly string[][], fileName = `${GOOD_MARKET.title}.csv`, folder = '1 場地'): BundleInputFile {
  return csvFile(folder, fileName, [VENUE_HEADER, ...lines]);
}

function sessionFile(venueName: string, fileName = `${GOOD_MARKET.title}.csv`): BundleInputFile {
  // 欄位：場地代碼、場地名稱、行政區、時段、營業日、開始時間、結束時間、備註
  return csvFile('2 營業時段', fileName, [
    SESSION_HEADER,
    ['', venueName, '中區', SESSION_TYPES.night_market.label, '每天', '17:00', '01:00', ''],
  ]);
}

function spec(over: Partial<BundleSpec> = {}): BundleSpec {
  return {
    id: '20261209-test-bundle',
    label: '測試寫入包',
    madeOn: TODAY,
    publish: true,
    replaceDrafts: [],
    ...over,
  };
}

function okBundle(result: ReturnType<typeof buildBundle>): WriteBundle {
  if (!result.ok) throw new Error(`寫入包應該產生，卻有問題：\n${result.problems.join('\n')}`);
  return result.bundle;
}

function problemsOf(result: ReturnType<typeof buildBundle>): string[] {
  if (result.ok) throw new Error('寫入包不該產生');
  return result.problems;
}

/** 位置確認的一項（中區，小數 6 位） */
function loc(over: Partial<Record<keyof BundleLocation, unknown>> = {}): BundleLocation {
  return {
    name: '甲夜市',
    district_code: '66000010',
    lng: 120.68001,
    lat: 24.140012,
    basis: '國土測繪中心臺灣通用電子地圖標示「甲夜市」',
    ...over,
  } as BundleLocation;
}

/** 分類調整的一項（東區，私人場地 → 民有市場） */
function lb(over: Partial<Record<keyof BundleLegalBasis, unknown>> = {}): BundleLegalBasis {
  return {
    name: '甲市場',
    district_code: '66000020',
    from: 'private_land',
    to: 'private_market',
    basis: '臺中市民有零售市場概況表列為民有市場',
    ...over,
  } as BundleLegalBasis;
}

describe('檔案順序（＝寫入順序：場地要先寫，營業時段才找得到場地）', () => {
  it('資料夾編號：「1 場地」→1、「12 攤位費」→12；沒有編號或編號後面沒空白的排最後', () => {
    expect(folderOrder('1 場地')).toBe(1);
    expect(folderOrder('12 攤位費')).toBe(12);
    expect(folderOrder('說明')).toBe(Number.MAX_SAFE_INTEGER);
    expect(folderOrder('3場地')).toBe(Number.MAX_SAFE_INTEGER);
  });

  it('依資料夾編號（數字大小，不是字串）→ 資料夾名稱 → 檔名排序', () => {
    const f = (folder: string, fileName: string) => ({ folder, fileName });
    const sorted = sortInputFiles([
      f('12 攤位費', 'a.csv'),
      f('說明', 'a.csv'),
      f('2 營業時段', 'b.csv'),
      f('1 場地', '乙.csv'),
      f('3 場地（估計位置）', 'a.csv'),
      f('1 場地', '甲.csv'),
      f('2 營業時段', 'a.csv'),
    ]);
    expect(sorted.map((x) => `${x.folder}/${x.fileName}`)).toEqual([
      '1 場地/乙.csv',
      '1 場地/甲.csv',
      '2 營業時段/a.csv',
      '2 營業時段/b.csv',
      '3 場地（估計位置）/a.csv',
      '12 攤位費/a.csv',
      '說明/a.csv',
    ]);
  });
});

describe('buildBundle：產生寫入包', () => {
  it('場地＋營業時段：照資料夾順序、來源自動帶入核對過的資料集、每一列＝App 會送出的列', () => {
    const venues = venueFile([venueLine({ name: '甲夜市' }), venueLine({ name: '乙夜市', aliases: '乙、乙觀光夜市' })]);
    const sessions = sessionFile('甲夜市');
    const result = buildBundle(spec({ replaceDrafts: [' 甲夜市 '] }), [sessions, venues]);
    const b = okBundle(result);

    expect(b).toMatchObject({ format: BUNDLE_FORMAT, id: '20261209-test-bundle', label: '測試寫入包', made_on: TODAY });
    expect(b.publish).toBe(true);
    expect(b.replace_drafts).toEqual(['甲夜市']); // 前後空白拿掉
    expect(b.files.map((f) => f.entity_type)).toEqual(['venues', 'venue_sessions']);
    expect(b.files.map((f) => f.file_name)).toEqual([`${GOOD_MARKET.title}.csv`, `${GOOD_MARKET.title}.csv`]);
    for (const f of b.files) {
      expect(f.source).toEqual({
        kind: 'gov_open_data',
        title: GOOD_MARKET.title,
        publisher: GOOD_MARKET.publisher,
        url: GOOD_MARKET.url,
      });
    }

    // 和 App 讀同一個 CSV 的結果一模一樣（App 改了規則，這裡跟著變）
    const appVenues = prepareImport('venues', toCsvText([VENUE_HEADER, ...[venueLine({ name: '甲夜市' }), venueLine({ name: '乙夜市', aliases: '乙、乙觀光夜市' })]]), TODAY);
    if (!appVenues.ok) throw new Error(appVenues.message);
    expect(b.files[0]!.rows).toEqual(preparedRows(appVenues.prepared));
    expect(b.files[0]!.rows.map((r) => r.raw.name)).toEqual(['甲夜市', '乙夜市']);
    expect(b.files[1]!.rows).toHaveLength(1);
    expect(b.files[1]!.rows[0]!.raw).toMatchObject({ venue_name: '甲夜市', session_type: 'night_market' });

    expect(bundleCounts(b)).toEqual({ venues: 2, venue_sessions: 1, stall_fee_plans: 0 });
    if (!result.ok) throw new Error('unreachable');
    expect(result.lines).toEqual([
      `1 場地/${GOOD_MARKET.title}.csv：場地 2 筆`,
      `2 營業時段/${GOOD_MARKET.title}.csv：營業時段 1 筆`,
    ]);
  });

  it('不是核對過的資料集：要用 sources 指定來源（「資料夾/檔名」優先於檔名）；指定的來源也要通過 App 的檢查', () => {
    const file = venueFile([venueLine({ name: '丙市集' })], '主辦單位公告.csv');
    expect(problemsOf(buildBundle(spec(), [file])).join('\n')).toContain('請用 sources 指定這個檔案的資料來源');

    const notice = {
      kind: 'organizer_notice' as const,
      title: '丙市集招商公告',
      publisher: '丙市集管理委員會',
      url: 'https://example.org/notice',
    };
    const b = okBundle(
      buildBundle(spec({ sources: { '主辦單位公告.csv': { ...notice, title: '不該用到' }, '1 場地/主辦單位公告.csv': notice } }), [
        file,
      ]),
    );
    expect(b.files[0]!.source).toEqual(notice);

    const bad = problemsOf(buildBundle(spec({ sources: { '主辦單位公告.csv': { ...notice, url: 'http://example.org' } } }), [file]));
    expect(bad.join('\n')).toContain('資料來源不對');
  });

  it('直接寫入的來源比 App 嚴格：一定要附網址、不收「其他」（ADR-0017 補充二）', () => {
    const file = venueFile([venueLine({ name: '丙市集' })], '主辦單位公告.csv');
    const notice = { kind: 'organizer_notice' as const, title: '丙市集招商公告', publisher: '丙市集管理委員會', url: '' };
    const other = { ...notice, kind: 'other' as const, url: 'https://example.org/x' };
    // App 自己的檢查兩個都放行（主辦單位公告可能是創辦人手上的紙本、其他是電話確認），擋下來的是直接寫入多加的規則
    expect(validateImportSource(notice).ok).toBe(true);
    expect(validateImportSource(other).ok).toBe(true);

    const noUrl = problemsOf(buildBundle(spec({ sources: { '主辦單位公告.csv': notice } }), [file]));
    expect(noUrl.join('\n')).toContain('資料來源不對：直接寫入的資料來源一定要附網址');
    const otherKind = problemsOf(buildBundle(spec({ sources: { '主辦單位公告.csv': other } }), [file]));
    expect(otherKind.join('\n')).toContain('資料來源不對：直接寫入只收政府開放資料、官方網站、主辦單位公告');

    // 官方網站＋網址可以（第四包：農民學院的市集導覽、市府新聞）
    const site = { kind: 'official_site' as const, title: '丙市集官方網站', publisher: '丙市集管理委員會', url: 'https://example.org/site' };
    expect(okBundle(buildBundle(spec({ sources: { '主辦單位公告.csv': site } }), [file])).files[0]!.source).toEqual(site);
  });

  it('新聞報導：攤位費、營業時段可以當出處（要寫媒體、附網址、備註寫哪一天的報導），場地清單不行（ADR-0017 補充四十三）', () => {
    const news = {
      kind: 'news' as const,
      title: '公有市場豬肉攤11月免租金',
      publisher: '測試日報',
      url: 'https://news.example.org/rent/1',
    };
    const NOTE = '測試日報 2025/10/29 報導引用公所的說法';
    const feeFile = (note: string) =>
      csvFile('1 攤位費', '租金報導.csv', [
        FEE_IMPORT_COLUMNS.map((c) => c.label),
        ['', '甲市場', '彰化縣彰化市', '豬肉攤', '食品攤', '攤位租金', '2000', '6000', '元／每月', '', '', '', '', '', '', '', '', note],
      ]);
    const sessFile = (note: string) =>
      csvFile('2 營業時段', '時段報導.csv', [
        SESSION_HEADER,
        ['', '甲夜市', '彰化縣彰化市', SESSION_TYPES.night_market.label, '每週二、五', '17:00', '23:00', note],
      ]);
    const withNews = (over: Partial<Record<'title' | 'publisher' | 'url', string>> = {}) =>
      spec({ sources: { '租金報導.csv': { ...news, ...over }, '時段報導.csv': { ...news, ...over } } });

    const b = okBundle(buildBundle(withNews(), [feeFile(NOTE), sessFile(NOTE)]));
    expect(b.files.map((f) => [f.entity_type, f.source])).toEqual([
      ['stall_fee_plans', news],
      ['venue_sessions', news],
    ]);
    expect(checkBundle(JSON.parse(formatBundle(b)), b.id)).toEqual([]);

    // 每一種少掉的都擋，而且說得出要補什麼
    const bad: [string, BundleSpec, BundleInputFile[], string][] = [
      ['沒寫媒體', withNews({ publisher: ' ' }), [feeFile(NOTE)], '新聞報導要寫是哪一家媒體'],
      ['沒附網址', withNews({ url: '' }), [feeFile(NOTE)], '直接寫入的資料來源一定要附網址'],
      ['網址是 http', withNews({ url: 'http://news.example.org/1' }), [feeFile(NOTE)], '網址要以 https:// 開頭'],
      ['沒寫標題', withNews({ title: '' }), [feeFile(NOTE)], '請填資料名稱'],
      ['攤位費備註沒寫哪一天', withNews(), [feeFile('公所說的')], '第 2 列：來源是新聞報導，備註要寫哪一天的報導'],
      ['攤位費沒有備註', withNews(), [feeFile('')], '備註要寫哪一天的報導'],
      ['時段備註只寫民國年', withNews(), [sessFile('115 年 3 月的報導')], '備註要寫哪一天的報導'],
    ];
    for (const [label, s, files, msg] of bad) {
      expect([label, problemsOf(buildBundle(s, files)).join('\n')]).toEqual([label, expect.stringContaining(msg)]);
    }

    // 場地清單：媒體、網址都寫了也不行
    const venues = venueFile([venueLine({ name: '甲夜市' })], '夜市報導.csv');
    expect(problemsOf(buildBundle(spec({ sources: { '夜市報導.csv': news } }), [venues])).join('\n')).toContain(
      '新聞報導只能當攤位費、營業時段的出處',
    );

    // repo 裡手改過的寫入包也擋：場地檔的來源改成新聞、備註拿掉日期、媒體拿掉
    const edit = (change: (x: WriteBundle) => void): string => {
      const copy = JSON.parse(formatBundle(b)) as WriteBundle;
      change(copy);
      return checkBundle(copy, copy.id).join('\n');
    };
    expect(edit((x) => (x.files[0]!.entity_type = 'venues'))).toContain('files[0].source 不對：新聞報導只能當攤位費、營業時段的出處');
    expect(edit((x) => (x.files[1]!.rows[0]!.raw.note = '沒有日期'))).toContain('files[1].rows[0]：來源是新聞報導，備註要寫哪一天');
    expect(edit((x) => (x.files[0]!.source.publisher = null))).toContain('files[0].source 不對：新聞報導要寫是哪一家媒體');
    expect(edit((x) => (x.files[0]!.source.url = null))).toContain('files[0].source 不對：直接寫入的資料來源一定要附網址');
  });

  it('App 的「CSV 匯入」沒有新聞報導這個選項（只有直接寫入用得到）', () => {
    expect(IMPORT_SOURCE_KINDS.map((k) => k.value)).toEqual(['gov_open_data', 'organizer_notice', 'official_site', 'other']);
  });

  it('任何一列在 App 會被擋下：整包不產生，說得出檔案與列號', () => {
    const file = venueFile([venueLine({ name: '甲夜市' }), venueLine({ name: '沒有緯度', lat: '' })]);
    const problems = problemsOf(buildBundle(spec(), [file]));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(new RegExp(`^1 場地/${GOOD_MARKET.title}\\.csv：第 3 列「沒有緯度」`));
  });

  it('App 會放行、但直接寫入不行的：手機號碼、座標小數不到 4 位、App 不會匯入的欄位', () => {
    const mobile = problemsOf(buildBundle(spec(), [venueFile([venueLine({ name: '甲夜市', phone: '0912-345-678' })])]));
    expect(mobile.join('\n')).toContain('手機號碼');

    const coarse = problemsOf(buildBundle(spec(), [venueFile([venueLine({ name: '甲夜市', lng: '120.67', lat: '24.14' })])]));
    expect(coarse.join('\n')).toContain('座標小數不到 4 位');

    const extra = csvFile('1 場地', `${GOOD_MARKET.title}.csv`, [
      [...VENUE_HEADER, '備考'],
      [...venueLine({ name: '甲夜市' }), '不會匯入的內容'],
    ]);
    expect(problemsOf(buildBundle(spec(), [extra])).join('\n')).toContain('App 不會匯入的欄位：備考');

    const sessionExtra = csvFile('2 營業時段', `${GOOD_MARKET.title}.csv`, [
      [...SESSION_HEADER, '備考'],
      ['', '甲夜市', '中區', SESSION_TYPES.night_market.label, '每天', '17:00', '01:00', '', 'x'],
    ]);
    expect(problemsOf(buildBundle(spec(), [venueFile([venueLine({ name: '甲夜市' })]), sessionExtra])).join('\n')).toContain(
      'App 不會匯入的欄位：備考',
    );
  });

  it('要換掉的舊草稿一定要在這包的場地裡、不能重複', () => {
    const file = venueFile([venueLine({ name: '甲夜市' })]);
    expect(problemsOf(buildBundle(spec({ replaceDrafts: ['乙夜市'] }), [file])).join('\n')).toContain('「乙夜市」不在這包的場地裡');
    expect(problemsOf(buildBundle(spec({ replaceDrafts: ['甲夜市', '甲夜市'] }), [file])).join('\n')).toContain('重複');
    const tooMany = Array.from({ length: BUNDLE_LIMITS.replaceDrafts + 1 }, () => '甲夜市');
    expect(problemsOf(buildBundle(spec({ replaceDrafts: tooMany }), [file])).join('\n')).toContain(
      `最多 ${BUNDLE_LIMITS.replaceDrafts} 個`,
    );
  });

  it('代碼、說明、日期、檔案數不對都不產生', () => {
    const file = venueFile([venueLine({ name: '甲夜市' })]);
    for (const id of ['taichung', '2026-12-09-taichung', '20261209_taichung', '20261209-Taichung', '20261209-', `20261209-${'a'.repeat(80)}`]) {
      expect(problemsOf(buildBundle(spec({ id }), [file])).join('\n')).toContain('寫入包代碼');
    }
    expect(problemsOf(buildBundle(spec({ label: '   ' }), [file])).join('\n')).toContain('說明要');
    expect(problemsOf(buildBundle(spec({ label: '字'.repeat(BUNDLE_LIMITS.label + 1) }), [file])).join('\n')).toContain('說明要');
    expect(problemsOf(buildBundle(spec({ madeOn: '2026/12/09' }), [file])).join('\n')).toContain('YYYY-MM-DD');
    expect(problemsOf(buildBundle(spec(), [])).join('\n')).toContain('沒有任何 CSV 檔案');
    const many = Array.from({ length: BUNDLE_LIMITS.files + 1 }, (_, i) => venueFile([venueLine({ name: `場地${i}` })], `${i}.csv`));
    expect(problemsOf(buildBundle(spec(), many)).join('\n')).toContain(`一包最多 ${BUNDLE_LIMITS.files} 個檔案`);
  });

  it('不是 CSV 的檔案（Excel／壓縮檔）：說明原因、不產生', () => {
    const zip: BundleInputFile = {
      folder: '1 場地',
      fileName: `${GOOD_MARKET.title}.csv`,
      bytes: new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]),
    };
    const problems = problemsOf(buildBundle(spec(), [zip]));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(`1 場地/${GOOD_MARKET.title}.csv：這不是 CSV 檔`);
  });

  it('publish=false 原樣保留（寫入後全部留在草稿）', () => {
    const b = okBundle(buildBundle(spec({ publish: false }), [venueFile([venueLine({ name: '甲夜市' })])]));
    expect(b.publish).toBe(false);
  });
});

describe('位置確認（locations）：把估計的位置改成確切的位置', () => {
  it('只有位置確認的寫入包：沒有檔案也可以，欄位整理成固定順序', () => {
    const shuffled = { basis: '依據', lat: 24.1401, lng: 120.6801, district_code: '66000010', name: '甲夜市' };
    const result = buildBundle(spec({ locations: [shuffled as unknown as BundleLocation, loc({ name: '乙夜市' })] }), []);
    const b = okBundle(result);
    expect(b.files).toEqual([]);
    expect(b.locations).toEqual([
      { name: '甲夜市', district_code: '66000010', lng: 120.6801, lat: 24.1401, basis: '依據' },
      loc({ name: '乙夜市' }),
    ]);
    expect(Object.keys(b.locations![0]!)).toEqual(['name', 'district_code', 'lng', 'lat', 'basis']);
    if (!result.ok) throw new Error('unreachable');
    expect(result.lines).toEqual(['位置確認：2 個場地']);
    expect(checkBundle(b, '20261209-test-bundle')).toEqual([]);
  });

  it('檔案＋位置確認可以同一包；沒有位置確認就不寫 locations 這個鍵（舊的寫入包格式不變）', () => {
    const both = okBundle(buildBundle(spec({ locations: [loc({ name: '乙夜市' })] }), [venueFile([venueLine({ name: '甲夜市' })])]));
    expect(both.files).toHaveLength(1);
    expect(both.locations).toHaveLength(1);
    const none = okBundle(buildBundle(spec({ locations: [] }), [venueFile([venueLine({ name: '甲夜市' })])]));
    expect('locations' in none).toBe(false);
  });

  it('沒有檔案也沒有位置確認：不產生', () => {
    expect(problemsOf(buildBundle(spec({ locations: [] }), [])).join('\n')).toContain('沒有任何 CSV 檔案，也沒有位置確認');
  });

  it.each<[string, unknown, string]>([
    ['多一個欄位（打錯字的欄位不能默默丟掉）', [{ ...loc(), note: 'x' }], '欄位要剛好是'],
    ['少一個欄位', [{ name: '甲夜市', district_code: '66000010', lng: 120.68001, lat: 24.140012 }], '欄位要剛好是'],
    ['名稱前後有空白（要和資料庫一字不差）', [loc({ name: ' 甲夜市' })], '前後不能有空白'],
    ['名稱空白', [loc({ name: '' })], '.name 要是'],
    ['名稱太長', [loc({ name: '字'.repeat(BUNDLE_LIMITS.name + 1) })], '.name 要是'],
    ['同一個場地兩次（臺／台算同一個）', [loc({ name: '臺中夜市' }), loc({ name: '台中夜市' })], '重複了'],
    ['行政區代碼不是 8 碼', [loc({ district_code: '6600001' })], 'district_code 要是 8 碼'],
    ['行政區代碼是數字', [loc({ district_code: 66000010 })], 'district_code 要是 8 碼'],
    ['經緯度是字串', [loc({ lng: '120.680010' })], '不在臺灣'],
    ['經緯度不在臺灣', [loc({ lng: 139.6917, lat: 35.6895 })], '不在臺灣'],
    ['經緯度對調', [loc({ lng: 24.140012, lat: 120.68001 })], '不在臺灣'],
    ['小數只有 3 位（不夠準）', [loc({ lng: 120.68 + 0.001 })], '小數要 4–6 位'],
    ['小數 7 位（伺服器只存 6 位）', [loc({ lat: 24.1400123 })], '小數要 4–6 位'],
    ['沒有依據', [loc({ basis: '  ' })], 'basis 要寫位置依據'],
    ['依據太長', [loc({ basis: '字'.repeat(BUNDLE_LIMITS.basis + 1) })], 'basis 要寫位置依據'],
    ['不是陣列', { name: '甲夜市' }, `locations 要是 1–${BUNDLE_LIMITS.locations} 個位置確認`],
    [
      `超過 ${BUNDLE_LIMITS.locations} 個`,
      Array.from({ length: BUNDLE_LIMITS.locations + 1 }, (_, i) => loc({ name: `場地${i}` })),
      `locations 要是 1–${BUNDLE_LIMITS.locations} 個位置確認`,
    ],
  ])('%s：不產生', (_name, locations, expected) => {
    const problems = problemsOf(buildBundle(spec({ locations: locations as BundleLocation[] }), []));
    expect(problems.join('\n')).toContain(expected);
  });

  it('小數位數看的是 JSON 數字本身：24.1400 讀進來是 24.14（2 位），不能靠補 0 湊位數', () => {
    expect(checkLocations([loc({ lat: 24.14 })]).join('\n')).toContain('小數要 4–6 位');
  });

  it('小數位數：4 位、6 位可以；科學記號當成不合格', () => {
    expect(checkLocations([loc({ lng: 120.6801, lat: 24.1401 })])).toEqual([]);
    expect(checkLocations([loc({ lng: 120.680011, lat: 24.140012 })])).toEqual([]);
    // 1e-7 這種寫法的小數位數看不出來（String(…) 會變成科學記號）
    expect(checkLocations([loc({ lng: 1.5e-7 })]).join('\n')).toContain('不在臺灣');
    expect(checkLocations([])).toEqual([`locations 要是 1–${BUNDLE_LIMITS.locations} 個位置確認`]);
  });
});

describe('位置確認的 from（改正開放資料原本就錯的座標，ADR-0017 補充二十一）', () => {
  // 臺北市攤販集中場 121594 的建國假日玉市：資料庫是 121.538444, 25.036（尾數的 0 印出來就不見了）
  const fix = (over: Partial<Record<keyof BundleLocation, unknown>> = {}) =>
    loc({ lng: 121.537888, lat: 25.038745, district_code: '63000020', from: { lng: 121.538444, lat: 25.036 }, ...over });

  it('有 from 可以產生；from 不設小數下限（資料庫印出來的 25.036 就是 25.036000）；欄位順序固定、from 放最後', () => {
    expect(checkLocations([fix()])).toEqual([]);
    const result = buildBundle(spec({ locations: [fix(), loc({ name: '乙夜市' })] }), []);
    const b = okBundle(result);
    expect(Object.keys(b.locations![0]!)).toEqual(['name', 'district_code', 'lng', 'lat', 'basis', 'from']);
    expect(b.locations![0]!.from).toEqual({ lng: 121.538444, lat: 25.036 });
    expect('from' in b.locations![1]!).toBe(false);
    if (!result.ok) throw new Error('unreachable');
    expect(result.lines).toEqual(['位置確認：2 個場地（其中 1 個改正開放資料原本的座標）']);
    expect(checkBundle(b, '20261209-test-bundle')).toEqual([]);
  });

  it('from 的鍵順序寫反也一樣（輸出固定成 lng、lat）', () => {
    const b = okBundle(buildBundle(spec({ locations: [fix({ from: { lat: 25.036, lng: 121.538444 } })] }), []));
    expect(Object.keys(b.locations![0]!.from!)).toEqual(['lng', 'lat']);
  });

  it.each<[string, unknown, string]>([
    ['from 不是物件', '121.538444,25.036', '.from 要是 {lng, lat}'],
    ['from 是陣列', [121.538444, 25.036], '.from 要是 {lng, lat}'],
    ['from 多一個欄位', { lng: 121.538444, lat: 25.036, note: 'x' }, '.from 要是 {lng, lat}'],
    ['from 少一個欄位', { lng: 121.538444 }, '.from 要是 {lng, lat}'],
    ['from 是字串數字', { lng: '121.538444', lat: 25.036 }, '.from 的經緯度不在臺灣'],
    ['from 不在臺灣', { lng: 139.6917, lat: 35.6895 }, '.from 的經緯度不在臺灣'],
    ['from 小數 7 位（資料庫只存 6 位，比不到）', { lng: 121.5384441, lat: 25.036 }, '.from 的經緯度小數最多 6 位'],
    ['from 和新位置一樣（沒有要改）', { lng: 121.537888, lat: 25.038745 }, '.from 和新位置一樣'],
    ['from 離新位置超過 3 公里（伺服器用新位置找場地，會找不到）', { lng: 121.5, lat: 25.0 }, '.from 離新位置超過 3 公里'],
  ])('%s：不產生', (_name, from, expected) => {
    const problems = problemsOf(buildBundle(spec({ locations: [fix({ from })] }), []));
    expect(problems.join('\n')).toContain(expected);
  });

  it('from 的鍵名打錯（form）：整項欄位不對，不會被當成沒有 from 而默默不改', () => {
    const { from: _f, ...rest } = fix();
    const typo = { ...rest, form: { lng: 121.538444, lat: 25.036 } };
    expect(checkLocations([typo]).join('\n')).toContain('的欄位要剛好是');
  });

  it('新位置本身不對時不另外比 from（只報新位置的問題）', () => {
    const problems = checkLocations([fix({ lng: 139.6917, lat: 35.6895 })]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('的經緯度不在臺灣');
  });

  it('3 公里邊界：差 2.9 公里可以', () => {
    // 緯度 1 度約 111 公里：0.026 度約 2.9 公里
    expect(checkLocations([fix({ from: { lng: 121.537888, lat: 25.012745 } })])).toEqual([]);
  });
});

/** 類型調整的一項（東區，其他 → 民有市場） */
function vk(over: Partial<Record<keyof BundleVenueKind, unknown>> = {}): BundleVenueKind {
  return {
    name: '甲市場',
    district_code: '66000020',
    from: 'other',
    to: 'private_market',
    basis: '臺中市民有零售市場概況表列為民有零售市場',
    ...over,
  } as BundleVenueKind;
}

describe('分類調整（legal_bases）：私人場地 ↔ 民有市場、待驗證的公有市場 → 民有市場、待驗證的合法夜市或攤販集中區 → 未查證', () => {
  it('只有分類調整的寫入包：沒有檔案也可以，欄位整理成固定順序', () => {
    const shuffled = { basis: '依據', to: 'private_market', from: 'private_land', district_code: '66000020', name: '甲市場' };
    const result = buildBundle(spec({ legalBases: [shuffled as unknown as BundleLegalBasis, lb({ name: '乙市場' })] }), []);
    const b = okBundle(result);
    expect(b.files).toEqual([]);
    expect(b.legal_bases).toEqual([
      { name: '甲市場', district_code: '66000020', from: 'private_land', to: 'private_market', basis: '依據' },
      lb({ name: '乙市場' }),
    ]);
    expect(Object.keys(b.legal_bases![0]!)).toEqual(['name', 'district_code', 'from', 'to', 'basis']);
    expect('locations' in b).toBe(false);
    if (!result.ok) throw new Error('unreachable');
    expect(result.lines).toEqual(['分類調整：2 個場地']);
    expect(checkBundle(b, '20261209-test-bundle')).toEqual([]);
  });

  it('改回來（民有市場 → 私人場地）、公有市場 → 民有市場也可以；同名但不同區算不同場地', () => {
    expect(checkLegalBases([lb({ from: 'private_market', to: 'private_land' })])).toEqual([]);
    // 公有市場 → 民有市場：結構上可以，「只限待驗證的場地」由伺服器看正式資料庫判斷（ADR-0018 補充二）
    expect(checkLegalBases([lb({ from: 'public_market', to: 'private_market' })])).toEqual([]);
    expect(checkLegalBases([lb(), lb({ district_code: '66000040' })])).toEqual([]);
  });

  it('合法夜市、攤販集中區 → 合法性未查證也可以（只限待驗證的場地，由伺服器判斷；ADR-0021 補充一、補充十三）', () => {
    expect(checkLegalBases([lb({ from: 'licensed_night_market', to: 'unknown' })])).toEqual([]);
    expect(checkLegalBases([lb({ from: 'vendor_zone', to: 'unknown' })])).toEqual([]);
  });

  it('檔案、位置確認、分類調整可以同一包；沒有分類調整就不寫 legal_bases 這個鍵（舊的寫入包格式不變）', () => {
    const all = okBundle(
      buildBundle(spec({ locations: [loc({ name: '乙夜市' })], legalBases: [lb()] }), [
        venueFile([venueLine({ name: '甲夜市' })]),
      ]),
    );
    expect(all.files).toHaveLength(1);
    expect(all.locations).toHaveLength(1);
    expect(all.legal_bases).toHaveLength(1);
    const none = okBundle(buildBundle(spec({ legalBases: [] }), [venueFile([venueLine({ name: '甲夜市' })])]));
    expect('legal_bases' in none).toBe(false);
  });

  it('沒有檔案、沒有位置確認、也沒有分類調整、類型調整、行政區指定、營業時段刪除、別名補充、簡介更新、攤位清單、招商、休市、地址改正、歇業註記、管理單位與電話或攤位費方案結束：不產生', () => {
    const empty = spec({
      locations: [],
      legalBases: [],
      venueKinds: [],
      districts: [],
      sessionRemovals: [],
      aliases: [],
      descriptions: [],
      stallLists: [],
      recruitments: [],
      closures: [],
      addresses: [],
      closedVenues: [],
      contacts: [],
      feeEnds: [],
    });
    expect(problemsOf(buildBundle(empty, [])).join('\n')).toContain(
      '沒有任何 CSV 檔案，也沒有位置確認、分類調整、類型調整、行政區指定、營業時段刪除、別名補充、簡介更新、攤位清單、招商、休市、地址改正、歇業註記、管理單位與電話或攤位費方案結束',
    );
  });

  it('只收這五種改法（和伺服器的 admin_reclassify_legal_basis 相同）；只有改成「合法性未查證」那兩種會讓 find_venues 預設不列', () => {
    expect(LEGAL_BASIS_RECLASSIFICATIONS.map(([f, t]) => `${f}>${t}`)).toEqual([
      'private_land>private_market',
      'private_market>private_land',
      'public_market>private_market',
      'licensed_night_market>unknown',
      'vendor_zone>unknown',
    ]);
    // 改前都是查證過的類別（未查證改成任何分類都等於查證，不開放）；改後是查證過的類別，或改回未查證
    for (const [from, to] of LEGAL_BASIS_RECLASSIFICATIONS) {
      expect(`${from}:${LEGAL_BASIS[from].verified}`).toBe(`${from}:true`);
      expect(`${to}:${LEGAL_BASIS[to].verified}`).toBe(`${to}:${to !== 'unknown'}`);
    }
    // 改回未查證、從公有市場改走的，都只限待驗證的場地（開放資料照抄或轉檔猜的分類；有人查證過的以查證的為準）
    expect(LEGAL_BASIS_UNVERIFIED_ONLY).toEqual([
      'public_market>private_market',
      'licensed_night_market>unknown',
      'vendor_zone>unknown',
    ]);
    const moves = LEGAL_BASIS_RECLASSIFICATIONS.map(([f, t]) => `${f}>${t}`);
    for (const m of LEGAL_BASIS_UNVERIFIED_ONLY) expect(moves).toContain(m);
    // 改成「合法性未查證」的每一種，都只限待驗證的場地（有人查證過的，不能由寫入包說成沒查證過）
    for (const m of moves.filter((x) => x.endsWith('>unknown'))) expect(LEGAL_BASIS_UNVERIFIED_ONLY).toContain(m);
  });

  it.each<[string, unknown, string]>([
    ['多一個欄位（打錯字的欄位不能默默丟掉）', [{ ...lb(), note: 'x' }], '欄位要剛好是'],
    ['少一個欄位', [{ name: '甲市場', district_code: '66000020', from: 'private_land', to: 'private_market' }], '欄位要剛好是'],
    ['名稱前後有空白（要和資料庫一字不差）', [lb({ name: '甲市場 ' })], '前後不能有空白'],
    ['名稱空白', [lb({ name: '' })], '.name 要是'],
    ['名稱太長', [lb({ name: '字'.repeat(BUNDLE_LIMITS.name + 1) })], '.name 要是'],
    ['同一區同一個場地兩次（臺／台算同一個）', [lb({ name: '臺中市場' }), lb({ name: '台中市場' })], '重複了'],
    ['行政區代碼不是 8 碼', [lb({ district_code: '6600002' })], 'district_code 要是 8 碼'],
    ['行政區代碼是數字', [lb({ district_code: 66000020 })], 'district_code 要是 8 碼'],
    ['改成公有市場（要有人確認，不能直接寫入）', [lb({ to: 'public_market' })], 'from、to 只能是'],
    ['民有市場改成公有市場（反方向不開放）', [lb({ from: 'private_market', to: 'public_market' })], 'from、to 只能是'],
    ['公有市場改成私人場地（沒有開放）', [lb({ from: 'public_market', to: 'private_land' })], 'from、to 只能是'],
    ['從未查證改過來', [lb({ from: 'unknown' })], 'from、to 只能是'],
    ['攤販集中區改成民有市場（只開放改成未查證）', [lb({ from: 'vendor_zone' })], 'from、to 只能是'],
    ['攤販集中區改成合法夜市（要有人確認）', [lb({ from: 'vendor_zone', to: 'licensed_night_market' })], 'from、to 只能是'],
    ['未查證改成攤販集中區（反方向不開放）', [lb({ from: 'unknown', to: 'vendor_zone' })], 'from、to 只能是'],
    ['用中文名稱（要用代碼）', [lb({ to: '民有市場' })], 'from、to 只能是'],
    ['from 和 to 一樣', [lb({ to: 'private_land' })], '沒有要改的'],
    ['沒有依據', [lb({ basis: ' ' })], 'basis 要寫調整的依據'],
    ['依據太長', [lb({ basis: '字'.repeat(BUNDLE_LIMITS.basis + 1) })], 'basis 要寫調整的依據'],
    ['不是陣列', { name: '甲市場' }, `legal_bases 要是 1–${BUNDLE_LIMITS.legalBases} 個分類調整`],
    [
      `超過 ${BUNDLE_LIMITS.legalBases} 個`,
      Array.from({ length: BUNDLE_LIMITS.legalBases + 1 }, (_, i) => lb({ name: `場地${i}` })),
      `legal_bases 要是 1–${BUNDLE_LIMITS.legalBases} 個分類調整`,
    ],
  ])('%s：不產生', (_name, legalBases, expected) => {
    const problems = problemsOf(buildBundle(spec({ legalBases: legalBases as BundleLegalBasis[] }), []));
    expect(problems.join('\n')).toContain(expected);
  });
});

describe('類型調整（venue_kinds）：例如「其他」→「民有市場」', () => {
  it('只有類型調整的寫入包：沒有檔案也可以，欄位整理成固定順序', () => {
    const shuffled = { basis: '依據', to: 'private_market', from: 'other', district_code: '66000020', name: '甲市場' };
    const result = buildBundle(spec({ venueKinds: [shuffled as unknown as BundleVenueKind, vk({ name: '乙市場' })] }), []);
    const b = okBundle(result);
    expect(b.files).toEqual([]);
    expect(b.venue_kinds).toEqual([
      { name: '甲市場', district_code: '66000020', from: 'other', to: 'private_market', basis: '依據' },
      vk({ name: '乙市場' }),
    ]);
    expect(Object.keys(b.venue_kinds![0]!)).toEqual(['name', 'district_code', 'from', 'to', 'basis']);
    expect('locations' in b || 'legal_bases' in b).toBe(false);
    if (!result.ok) throw new Error('unreachable');
    expect(result.lines).toEqual(['類型調整：2 個場地']);
    expect(checkBundle(b, '20261209-test-bundle')).toEqual([]);
  });

  it('任何兩個場地類型之間都可以改（類型只是顯示用的分類，不像合法性只收一組）；同名但不同區算不同場地', () => {
    expect(checkVenueKinds([vk({ from: 'private_market', to: 'other' })])).toEqual([]);
    expect(checkVenueKinds([vk({ from: 'public_market', to: 'night_market' })])).toEqual([]);
    expect(checkVenueKinds([vk(), vk({ district_code: '66000040' })])).toEqual([]);
  });

  it('可以填的類型＝App 的場地類型（含民有市場），順序和選項相同', () => {
    expect(VENUE_KIND_CODES).toEqual(Object.keys(VENUE_KINDS));
    expect(VENUE_KIND_CODES).toContain('private_market');
  });

  it('App 的場地類型和資料庫 enum 一模一樣（migration 建立的值＋之後加的值，含順序）', () => {
    // 伺服器端的檢查（apply-bundles.sql、admin_reclassify_venue_kind）用 enum_range；兩邊不同步的話，
    // Jest 放行的寫入包會在正式資料庫整包被擋，或 App 有資料庫不認得的類型
    const dir = join(ROOT, 'supabase/migrations');
    const sql = readdirSync(dir)
      .filter((n) => n.endsWith('.sql'))
      .sort()
      .map((n) => readFileSync(join(dir, n), 'utf8'))
      .join('\n');
    const created = /create type public\.venue_kind as enum \(([^)]*)\)/.exec(sql);
    expect(created).not.toBeNull();
    const labels = [...created![1]!.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!);
    for (const m of sql.matchAll(/alter type public\.venue_kind add value if not exists '([a-z_]+)' after '([a-z_]+)'/g)) {
      labels.splice(labels.indexOf(m[2]!) + 1, 0, m[1]!);
    }
    expect(labels).toEqual([...VENUE_KIND_CODES]);
  });

  it('檔案、位置確認、分類調整、類型調整可以同一包；沒有類型調整就不寫 venue_kinds 這個鍵（舊的寫入包格式不變）', () => {
    const all = okBundle(
      buildBundle(spec({ locations: [loc({ name: '乙夜市' })], legalBases: [lb()], venueKinds: [vk()] }), [
        venueFile([venueLine({ name: '甲夜市' })]),
      ]),
    );
    expect(all.files).toHaveLength(1);
    expect(all.locations).toHaveLength(1);
    expect(all.legal_bases).toHaveLength(1);
    expect(all.venue_kinds).toHaveLength(1);
    expect(checkBundle(all, '20261209-test-bundle')).toEqual([]);
    const none = okBundle(buildBundle(spec({ venueKinds: [] }), [venueFile([venueLine({ name: '甲夜市' })])]));
    expect('venue_kinds' in none).toBe(false);
  });

  it.each<[string, unknown, string]>([
    ['多一個欄位（打錯字的欄位不能默默丟掉）', [{ ...vk(), note: 'x' }], '欄位要剛好是'],
    ['少一個欄位', [{ name: '甲市場', district_code: '66000020', from: 'other', to: 'private_market' }], '欄位要剛好是'],
    ['名稱前後有空白（要和資料庫一字不差）', [vk({ name: ' 甲市場' })], '前後不能有空白'],
    ['名稱空白', [vk({ name: '' })], '.name 要是'],
    ['同一區同一個場地兩次（臺／台算同一個）', [vk({ name: '臺中市場' }), vk({ name: '台中市場' })], '重複了'],
    ['行政區代碼不是 8 碼', [vk({ district_code: '660000201' })], 'district_code 要是 8 碼'],
    ['合法性的值不是場地類型', [vk({ from: 'private_land' })], 'from、to 要是場地類型的代碼'],
    ['用中文名稱（要用代碼）', [vk({ to: '民有市場' })], 'from、to 要是場地類型的代碼'],
    ['大小寫不同', [vk({ to: 'PRIVATE_MARKET' })], 'from、to 要是場地類型的代碼'],
    ['from 和 to 一樣', [vk({ to: 'other' })], '沒有要改的'],
    ['沒有依據', [vk({ basis: '' })], 'basis 要寫調整的依據'],
    ['依據太長', [vk({ basis: '字'.repeat(BUNDLE_LIMITS.basis + 1) })], 'basis 要寫調整的依據'],
    ['不是陣列', { name: '甲市場' }, `venue_kinds 要是 1–${BUNDLE_LIMITS.venueKinds} 個類型調整`],
    [
      `超過 ${BUNDLE_LIMITS.venueKinds} 個`,
      Array.from({ length: BUNDLE_LIMITS.venueKinds + 1 }, (_, i) => vk({ name: `場地${i}` })),
      `venue_kinds 要是 1–${BUNDLE_LIMITS.venueKinds} 個類型調整`,
    ],
  ])('%s：不產生', (_name, venueKinds, expected) => {
    const problems = problemsOf(buildBundle(spec({ venueKinds: venueKinds as BundleVenueKind[] }), []));
    expect(problems.join('\n')).toContain(expected);
  });
});

/** 行政區指定的一項（中區 → 東區） */
function dc(over: Partial<Record<keyof BundleDistrict, unknown>> = {}): BundleDistrict {
  return {
    name: '甲市場',
    from: '66000010',
    to: '66000020',
    basis: '門牌檔寫東區，位置在中區與東區交界',
    ...over,
  } as BundleDistrict;
}

describe('行政區指定（districts）：交界處被判到隔壁區的場地，改成門牌檔與地址寫的區', () => {
  it('只有行政區指定的寫入包：沒有檔案也可以，欄位整理成固定順序', () => {
    const shuffled = { basis: '依據', to: '66000020', from: '66000010', name: '甲市場' };
    const result = buildBundle(
      spec({ publish: false, districts: [shuffled as unknown as BundleDistrict, dc({ name: '乙市場' })] }),
      [],
    );
    const b = okBundle(result);
    expect(b.files).toEqual([]);
    expect(b.districts).toEqual([{ name: '甲市場', from: '66000010', to: '66000020', basis: '依據' }, dc({ name: '乙市場' })]);
    expect(Object.keys(b.districts![0]!)).toEqual(['name', 'from', 'to', 'basis']);
    expect('locations' in b || 'legal_bases' in b || 'venue_kinds' in b).toBe(false);
    if (!result.ok) throw new Error('unreachable');
    expect(result.lines).toEqual(['行政區指定：2 個場地']);
    expect(checkBundle(b, '20261209-test-bundle')).toEqual([]);
  });

  it('同名但現在在不同區算不同場地；跨縣市交界也可以（離場地多遠的區能指定，由伺服器判斷）', () => {
    expect(checkDistricts([dc(), dc({ from: '66000040' })])).toEqual([]);
    expect(checkDistricts([dc({ from: '63000050', to: '65000010' })])).toEqual([]);
  });

  it('檔案、位置確認、分類調整、類型調整、行政區指定可以同一包；沒有行政區指定就不寫 districts 這個鍵（舊的寫入包格式不變）', () => {
    const all = okBundle(
      buildBundle(
        spec({ locations: [loc({ name: '乙夜市' })], legalBases: [lb()], venueKinds: [vk()], districts: [dc()] }),
        [venueFile([venueLine({ name: '甲夜市' })])],
      ),
    );
    expect(all.files).toHaveLength(1);
    expect(all.districts).toHaveLength(1);
    expect(checkBundle(all, '20261209-test-bundle')).toEqual([]);
    const none = okBundle(buildBundle(spec({ districts: [] }), [venueFile([venueLine({ name: '甲夜市' })])]));
    expect('districts' in none).toBe(false);
  });

  it.each<[string, unknown, string]>([
    ['多一個欄位（打錯字的欄位不能默默丟掉）', [{ ...dc(), note: 'x' }], '欄位要剛好是'],
    ['少一個欄位', [{ name: '甲市場', from: '66000010', to: '66000020' }], '欄位要剛好是'],
    [
      '多寫了分類調整的 district_code（行政區指定用 from 找場地）',
      [{ ...dc(), district_code: '66000010' }],
      '欄位要剛好是',
    ],
    ['不是物件', ['甲市場'], '欄位要剛好是'],
    ['名稱前後有空白（要和資料庫一字不差）', [dc({ name: ' 甲市場' })], '前後不能有空白'],
    ['名稱空白', [dc({ name: '' })], '.name 要是'],
    ['名稱太長', [dc({ name: '字'.repeat(BUNDLE_LIMITS.name + 1) })], '.name 要是'],
    [
      '同一區同一個場地兩次（臺／台算同一個；第二次會變成「已經在新的區」）',
      [dc({ name: '臺中市場' }), dc({ name: '台中市場', to: '66000030' })],
      '重複了',
    ],
    ['from 是縣市代碼（5 碼）', [dc({ from: '66000' })], 'from、to 要是 8 碼的行政區代碼'],
    ['to 是數字', [dc({ to: 66000020 })], 'from、to 要是 8 碼的行政區代碼'],
    ['用區名（要用代碼）', [dc({ to: '東區' })], 'from、to 要是 8 碼的行政區代碼'],
    ['from 和 to 一樣', [dc({ to: '66000010' })], '沒有要改的'],
    ['沒有依據', [dc({ basis: ' ' })], 'basis 要寫指定的依據'],
    ['依據太長', [dc({ basis: '字'.repeat(BUNDLE_LIMITS.basis + 1) })], 'basis 要寫指定的依據'],
    ['不是陣列', { name: '甲市場' }, `districts 要是 1–${BUNDLE_LIMITS.districts} 個行政區指定`],
    [
      `超過 ${BUNDLE_LIMITS.districts} 個`,
      Array.from({ length: BUNDLE_LIMITS.districts + 1 }, (_, i) => dc({ name: `場地${i}` })),
      `districts 要是 1–${BUNDLE_LIMITS.districts} 個行政區指定`,
    ],
  ])('%s：不產生', (_name, districts, expected) => {
    const problems = problemsOf(buildBundle(spec({ districts: districts as BundleDistrict[] }), []));
    expect(problems.join('\n')).toContain(expected);
  });
});

/** 營業時段刪除的一項（烏日區：早市標成了夜市的那一筆） */
function sr(over: Partial<Record<keyof BundleSessionRemoval, unknown>> = {}): BundleSessionRemoval {
  return {
    name: '甲市場',
    district_code: '66000230',
    session_type: 'night_market',
    recurrence: { kind: 'daily', except_byday: [1] },
    opens_at: '06:00',
    closes_at: '13:00',
    reason: '官方資料的營業時間是 06:00–13:00，是早市不是夜市；改用正確的時段重新寫入',
    ...over,
  } as BundleSessionRemoval;
}

/** 別名補充的一項（士林區） */
function al(over: Partial<Record<keyof BundleAlias, unknown>> = {}): BundleAlias {
  return {
    name: '甲夜市',
    district_code: '63000110',
    add: ['甲觀光夜市'],
    basis: '經濟部夜市資料的市集特色寫「甲觀光夜市」',
    ...over,
  } as BundleAlias;
}

/** 簡介更新的一項（臺南市仁德區：正在重建的公有市場，原本沒有簡介） */
function ds(over: Partial<Record<keyof BundleDescription, unknown>> = {}): BundleDescription {
  return {
    name: '甲市場',
    district_code: '67000270',
    from: null,
    to: '市場正在重建：2026 年 3 月動土，預計 2027 年完成（測試市場處 2026/3/6 公布）。施工期間攤位在哪裡，請先問市場處。',
    url: 'https://www.example.org/news/1',
    basis: '市場處 2026-03-06 新聞寫「動土」「在 116 年完成」',
    ...over,
  } as BundleDescription;
}

/** 地址改正的一項（西屯區：名冊地址在北屯區住宅區的那一個市場） */
function ad(over: Partial<Record<keyof BundleAddress, unknown>> = {}): BundleAddress {
  return {
    name: '甲市場',
    district_code: '66000060',
    from: '臺中市北屯區甲街24巷48號',
    to: '臺中市西屯區乙路二段189巷57號',
    basis: '觀光署觀光資訊資料庫寫的地址；門牌檔有這個門牌；底圖的市場標示在這個街廓',
    ...over,
  } as BundleAddress;
}

/** 歇業註記的一項（屏東市：經濟部夜市清單裡、已經結束營業的那一個夜市；來源是新聞報導） */
function cl(over: Partial<Record<keyof BundleClosedVenue, unknown>> = {}): BundleClosedVenue {
  return {
    name: '甲夜市',
    district_code: '10013010',
    source: {
      kind: 'news',
      title: '甲夜市走入歷史 地主收回土地',
      publisher: '測試日報',
      url: 'https://news.example.org/closed/1',
    },
    basis: '報導寫 2021 年 3 月底結束營業；商業發展署 2024 年 12 月的夜市名冊已經沒有列',
    ...over,
  } as BundleClosedVenue;
}

/** 歇業註記：只換來源的某幾個欄位 */
function clSource(over: Partial<Record<keyof BundleClosedVenue['source'], unknown>>): BundleClosedVenue {
  return cl({ source: { ...cl().source, ...over } });
}

/** 管理單位與電話的一項（宜蘭縣羅東鎮的公有市場：公所是管理單位，電話是公所總機） */
function ct(over: Partial<Record<keyof BundleContact, unknown>> = {}): BundleContact {
  return {
    name: '甲市場',
    district_code: '10002020',
    manager_org: '羅東鎮公所',
    contact_phone: '03-954-5102',
    url: 'https://data.gov.tw/dataset/42241',
    basis: '公所名單的總機電話；零售市場管理條例第 4 條：鄉鎮市的公有市場由公所管理',
    ...over,
  } as BundleContact;
}

/** 攤位費方案結束的一項（臺北市文山區：空攤明細表換新版，上個月寫的方案） */
function fe(over: Partial<Record<keyof BundleFeeEnd, unknown>> = {}): BundleFeeEnd {
  return {
    name: '甲市場',
    district_code: '63000080',
    plan_label: '空攤短期使用（6 個月）',
    goods_scope: 'other',
    reason: '市場處的空攤明細表換成 2027-01 版，金額重新寫入',
    ...over,
  } as BundleFeeEnd;
}

describe('營業時段刪除（session_removals）：刪掉之前的寫入包建錯的時段，同一包再寫入對的', () => {
  it('只有營業時段刪除的寫入包：沒有檔案也可以，欄位整理成固定順序', () => {
    const shuffled = {
      reason: '原因',
      closes_at: null,
      opens_at: null,
      recurrence: { kind: 'daily' },
      session_type: 'night_market',
      district_code: '64000010',
      name: '乙市場',
    };
    const result = buildBundle(
      spec({ publish: false, sessionRemovals: [sr(), shuffled as unknown as BundleSessionRemoval] }),
      [],
    );
    const b = okBundle(result);
    expect(b.files).toEqual([]);
    expect(b.session_removals).toHaveLength(2);
    expect(Object.keys(b.session_removals![1]!)).toEqual([
      'name',
      'district_code',
      'session_type',
      'recurrence',
      'opens_at',
      'closes_at',
      'reason',
    ]);
    expect('aliases' in b || 'districts' in b || 'locations' in b).toBe(false);
    if (!result.ok) throw new Error('unreachable');
    expect(result.lines).toEqual(['營業時段刪除：2 個時段']);
    expect(checkBundle(b, '20261209-test-bundle')).toEqual([]);
  });

  it('同一個場地的不同時段可以一起刪；時間沒填（null）也可以；營業日 JSON 的鍵順序不同算同一個', () => {
    expect(
      checkSessionRemovals([
        sr(),
        sr({ session_type: 'morning_market' }),
        sr({ opens_at: null, closes_at: null }),
        sr({ recurrence: { kind: 'weekly', byday: [6, 7] } }),
        // 只知道是哪一種市場的時段（ADR-0017 補充三十八）查到時間以後，要能照原樣刪掉換成完整的
        sr({ recurrence: { kind: 'unknown' }, opens_at: null, closes_at: null }),
      ]),
    ).toEqual([]);
    const sameRule = [
      sr({ recurrence: { kind: 'daily', except_byday: [1] } }),
      sr({ recurrence: { except_byday: [1], kind: 'daily' } }),
    ];
    expect(checkSessionRemovals(sameRule).join('\n')).toContain('重複了');
  });

  it('時段類型＝App 的時段類型、和資料庫 enum 一模一樣（含順序）', () => {
    expect(SESSION_TYPE_CODES).toEqual(SESSION_TYPE_ORDER);
    const migration = readFileSync(join(ROOT, 'supabase/migrations/20261130000005_venues.sql'), 'utf8');
    const m = /create type public\.session_type as enum \(([^)]*)\)/.exec(migration);
    expect(m).not.toBeNull();
    expect([...m![1]!.matchAll(/'([a-z_]+)'/g)].map((x) => x[1])).toEqual([...SESSION_TYPE_CODES]);
    // 之後的 migration 沒有再加時段類型（有的話這裡要一起改）
    for (const f of readdirSync(join(ROOT, 'supabase/migrations'))) {
      const text = readFileSync(join(ROOT, 'supabase/migrations', f), 'utf8');
      expect(/alter type public\.session_type/i.test(text) ? f : 'ok').toBe('ok');
    }
  });

  it.each<[string, unknown, string]>([
    ['多一個欄位（打錯字的欄位不能默默丟掉）', [{ ...sr(), note: 'x' }], '欄位要剛好是'],
    ['少一個欄位（沒寫結束時間要寫 null，不能省略）', [(({ closes_at: _c, ...rest }) => rest)(sr())], '欄位要剛好是'],
    ['不是物件', ['甲市場'], '欄位要剛好是'],
    ['名稱前後有空白（要和資料庫一字不差）', [sr({ name: '甲市場 ' })], '前後不能有空白'],
    ['名稱太長', [sr({ name: '字'.repeat(BUNDLE_LIMITS.name + 1) })], '.name 要是'],
    ['行政區代碼不是 8 碼', [sr({ district_code: '66000' })], 'district_code 要是 8 碼'],
    ['時段類型用中文（要用代碼）', [sr({ session_type: '夜市' })], 'session_type 要是時段類型的代碼'],
    ['時段類型不存在', [sr({ session_type: 'day_market' })], 'session_type 要是時段類型的代碼'],
    ['營業日是 App 的寫法（資料庫是 except_byday、不是 exceptByday）', [sr({ recurrence: '每天' })], 'recurrence 要是'],
    ['營業日沒有 kind', [sr({ recurrence: { except_byday: [1] } })], 'recurrence 要是'],
    ['營業日的 kind 資料庫不認得', [sr({ recurrence: { kind: 'monthly' } })], 'recurrence 要是'],
    ['時間不是 HH:MM（24:00）', [sr({ closes_at: '24:00' })], "opens_at、closes_at 要是 'HH:MM' 或 null"],
    ['時間少了前面的 0', [sr({ opens_at: '6:00' })], "opens_at、closes_at 要是 'HH:MM' 或 null"],
    ['時間帶秒數', [sr({ opens_at: '06:00:00' })], "opens_at、closes_at 要是 'HH:MM' 或 null"],
    ['時間是空字串（沒填要寫 null）', [sr({ opens_at: '' })], "opens_at、closes_at 要是 'HH:MM' 或 null"],
    ['沒有原因', [sr({ reason: '  ' })], 'reason 要寫刪除原因'],
    ['原因太長', [sr({ reason: '字'.repeat(BUNDLE_LIMITS.reason + 1) })], 'reason 要寫刪除原因'],
    ['同一個時段兩次（臺／台算同一個場地）', [sr({ name: '臺中市場' }), sr({ name: '台中市場' })], '重複了'],
    ['不是陣列', { name: '甲市場' }, `session_removals 要是 1–${BUNDLE_LIMITS.sessionRemovals} 個營業時段刪除`],
    [
      `超過 ${BUNDLE_LIMITS.sessionRemovals} 個`,
      Array.from({ length: BUNDLE_LIMITS.sessionRemovals + 1 }, (_, i) => sr({ name: `場地${i}` })),
      `session_removals 要是 1–${BUNDLE_LIMITS.sessionRemovals} 個營業時段刪除`,
    ],
  ])('%s：不產生', (_name, removals, expected) => {
    const problems = problemsOf(buildBundle(spec({ sessionRemovals: removals as BundleSessionRemoval[] }), []));
    expect(problems.join('\n')).toContain(expected);
  });

  it('原因去掉頭尾空白後 200 字剛好可以（和 admin_delete_fact 相同）', () => {
    expect(checkSessionRemovals([sr({ reason: ` ${'字'.repeat(BUNDLE_LIMITS.reason)} ` })])).toEqual([]);
  });
});

describe('別名補充（aliases）：官方資料裡的其他叫法加進場地別名，搜尋找得到', () => {
  it('只有別名補充的寫入包：沒有檔案也可以，欄位整理成固定順序', () => {
    const shuffled = { basis: '依據', add: ['乙觀光夜市', '乙夜市美食街'], district_code: '64000010', name: '乙市場' };
    const result = buildBundle(spec({ publish: false, aliases: [al(), shuffled as unknown as BundleAlias] }), []);
    const b = okBundle(result);
    expect(b.files).toEqual([]);
    expect(b.aliases![1]).toEqual({ name: '乙市場', district_code: '64000010', add: ['乙觀光夜市', '乙夜市美食街'], basis: '依據' });
    expect(Object.keys(b.aliases![1]!)).toEqual(['name', 'district_code', 'add', 'basis']);
    if (!result.ok) throw new Error('unreachable');
    expect(result.lines).toEqual(['別名補充：2 個場地']);
    expect(checkBundle(b, '20261209-test-bundle')).toEqual([]);
  });

  it('同名但不同區算不同場地；一個場地最多一次加 10 個', () => {
    expect(checkAliases([al(), al({ district_code: '64000010' })])).toEqual([]);
    expect(
      checkAliases([al({ add: Array.from({ length: BUNDLE_LIMITS.aliasAdds }, (_, i) => `甲夜市別名${i}`) })]),
    ).toEqual([]);
  });

  it.each<[string, unknown, string]>([
    ['多一個欄位', [{ ...al(), note: 'x' }], '欄位要剛好是'],
    ['用 aliases 當欄位名稱（要用 add：只加不換）', [{ name: '甲夜市', district_code: '63000110', aliases: ['x'], basis: 'y' }], '欄位要剛好是'],
    ['名稱前後有空白', [al({ name: ' 甲夜市' })], '前後不能有空白'],
    ['行政區代碼不是 8 碼', [al({ district_code: '63000' })], 'district_code 要是 8 碼'],
    ['同一個場地兩項（臺／台算同一個；要寫在同一項）', [al({ name: '臺北夜市' }), al({ name: '台北夜市', add: ['x'] })], '重複了'],
    ['add 不是陣列', [al({ add: '甲觀光夜市' })], 'add 要是 1–'],
    ['add 是空的', [al({ add: [] })], 'add 要是 1–'],
    [`add 超過 ${BUNDLE_LIMITS.aliasAdds} 個`, [al({ add: Array.from({ length: BUNDLE_LIMITS.aliasAdds + 1 }, (_, i) => `別名${i}`) })], 'add 要是 1–'],
    ['別名是空字串', [al({ add: [''] })], '.add[0] 要是'],
    ['別名前後有空白', [al({ add: ['甲觀光夜市 '] })], '.add[0] 要是'],
    ['別名有全形空白在前面', [al({ add: ['　甲觀光夜市'] })], '.add[0] 要是'],
    ['別名太長', [al({ add: ['字'.repeat(BUNDLE_LIMITS.alias + 1)] })], '.add[0] 要是'],
    ['別名不是文字', [al({ add: [1] })], '.add[0] 要是'],
    ['別名有頓號（匯入匯出用來切別名）', [al({ add: ['甲夜市、甲觀光夜市'] })], '不能有逗號、頓號、分號'],
    ['別名有逗號', [al({ add: ['甲,乙'] })], '不能有逗號、頓號、分號'],
    ['別名有全形分號', [al({ add: ['甲；乙'] })], '不能有逗號、頓號、分號'],
    ['別名有換行', [al({ add: ['甲\n乙'] })], '不能有逗號、頓號、分號'],
    ['別名和場地名稱一樣（臺／台也算一樣）', [al({ name: '臺北夜市', add: ['台北夜市'] })], '和場地名稱一樣'],
    ['同一項裡別名重複（臺／台也算重複）', [al({ add: ['臺中觀光夜市', '台中觀光夜市'] })], '重複了'],
    ['沒有依據', [al({ basis: '' })], 'basis 要寫別名的依據'],
    ['依據太長', [al({ basis: '字'.repeat(BUNDLE_LIMITS.basis + 1) })], 'basis 要寫別名的依據'],
    ['不是陣列', { name: '甲夜市' }, `aliases 要是 1–${BUNDLE_LIMITS.aliases} 個別名補充`],
    [
      `超過 ${BUNDLE_LIMITS.aliases} 個場地`,
      Array.from({ length: BUNDLE_LIMITS.aliases + 1 }, (_, i) => al({ name: `場地${i}` })),
      `aliases 要是 1–${BUNDLE_LIMITS.aliases} 個別名補充`,
    ],
  ])('%s：不產生', (_name, aliases, expected) => {
    const problems = problemsOf(buildBundle(spec({ aliases: aliases as BundleAlias[] }), []));
    expect(problems.join('\n')).toContain(expected);
  });

  it('每個場地的別名上限和 App「別名與簡介」相同（20 個、每個 100 字）', () => {
    const rpc = readFileSync(join(ROOT, 'supabase/migrations/20261204000007_admin_venue_about.sql'), 'utf8');
    expect(rpc).toContain('cardinality(v_aliases) > 20');
    expect(rpc).toContain(`char_length(a) > ${BUNDLE_LIMITS.alias}`);
    // 切別名的符號：和 RPC 擋的同一組
    expect(rpc).toContain("a ~ E'[,、;；，\\r\\n\\t]'");
  });
});

describe('簡介更新（descriptions）：改建中、快要停用、中繼市場的現況，寫在場地頁名稱下方', () => {
  it('只有簡介更新的寫入包：沒有檔案也可以，欄位整理成固定順序；摘要寫幾個拿掉簡介', () => {
    const shuffled = {
      basis: '新市場啟用公告',
      url: 'https://www.example.org/news/2',
      to: null,
      from: '這裡是改建期間的中繼市場（2026 年 10 月公布）。',
      district_code: '63000030',
      name: '乙市場',
    };
    const result = buildBundle(spec({ publish: false, descriptions: [ds(), shuffled as unknown as BundleDescription] }), []);
    const b = okBundle(result);
    expect(b.files).toEqual([]);
    expect(b.descriptions![1]).toEqual({
      name: '乙市場',
      district_code: '63000030',
      from: '這裡是改建期間的中繼市場（2026 年 10 月公布）。',
      to: null,
      url: 'https://www.example.org/news/2',
      basis: '新市場啟用公告',
    });
    expect(Object.keys(b.descriptions![1]!)).toEqual(['name', 'district_code', 'from', 'to', 'url', 'basis']);
    if (!result.ok) throw new Error('unreachable');
    expect(result.lines).toEqual(['簡介更新：2 個場地（其中 1 個拿掉簡介）']);
    expect(checkBundle(b, '20261209-test-bundle')).toEqual([]);
    const one = buildBundle(spec({ publish: false, descriptions: [ds()] }), []);
    if (!one.ok) throw new Error('unreachable');
    expect(one.lines).toEqual(['簡介更新：1 個場地']);
  });

  it('可以：同名不同區、換掉舊的簡介、剛好 300 字、年份的幾種寫法；原本的簡介不管寫什麼都照抄', () => {
    expect(checkDescriptions([ds(), ds({ district_code: '67000330' })])).toEqual([]);
    expect(checkDescriptions([ds({ from: '市場正在重建（2026 年 3 月公布）。' })])).toEqual([]);
    const full = `2026 年${'字'.repeat(BUNDLE_LIMITS.description - 6)}`;
    expect(Array.from(full)).toHaveLength(BUNDLE_LIMITS.description);
    expect(checkDescriptions([ds({ to: full })])).toEqual([]);
    expect(checkDescriptions([ds({ to: '預計2027年完工' })])).toEqual([]);
    expect(checkDescriptions([ds({ to: '新市場正在施工（市場處 2026/12/7 公布）' })])).toEqual([]);
    // from 是資料庫現在的樣子（可能是創辦人在 App 寫的）：沒有年份、有電話也照抄，才比得到
    expect(checkDescriptions([ds({ from: '有問題請打 06-279-6881' })])).toEqual([]);
  });

  it.each<[string, unknown, string]>([
    ['多一個欄位', [{ ...ds(), note: 'x' }], '欄位要剛好是'],
    [
      '少了 from（一定要寫現在的簡介：資料庫還是這個才改）',
      [{ name: '甲市場', district_code: '67000270', to: '2026 年改建', url: 'https://www.example.org/1', basis: 'y' }],
      '欄位要剛好是',
    ],
    ['用 description 當欄位名稱', [{ name: '甲市場', district_code: '67000270', description: 'x', url: 'y', basis: 'z' }], '欄位要剛好是'],
    ['不是物件', ['甲市場'], '欄位要剛好是'],
    ['名稱前後有空白', [ds({ name: '甲市場 ' })], '前後不能有空白'],
    ['行政區代碼不是 8 碼', [ds({ district_code: '67000' })], 'district_code 要是 8 碼'],
    ['同一個場地兩項（臺／台算同一個）', [ds({ name: '臺南市場' }), ds({ name: '台南市場' })], '重複了'],
    ['to 是空字串（拿掉簡介要寫 null）', [ds({ from: '2026 年改建', to: '' })], '.to 要是 1–'],
    ['from 是空字串（沒有簡介要寫 null）', [ds({ from: '' })], '.from 要是 1–'],
    ['to 後面有空白', [ds({ to: '2026 年改建。 ' })], '.to 要是 1–'],
    ['to 前面有全形空白', [ds({ to: '　2026 年改建。' })], '.to 要是 1–'],
    ['to 中間有換行', [ds({ to: '2026 年改建。\n請先問市場處。' })], '.to 要是 1–'],
    ['to 太長', [ds({ to: `2026 年${'字'.repeat(BUNDLE_LIMITS.description)}` })], '.to 要是 1–'],
    ['to 不是文字', [ds({ to: 2026 })], '.to 要是 1–'],
    ['from 和 to 一樣', [ds({ from: '2026 年改建。', to: '2026 年改建。' })], 'from 和 to 一樣'],
    ['from 和 to 都是 null', [ds({ to: null })], 'from 和 to 一樣'],
    ['to 有市話', [ds({ to: '2026 年改建，請打 06-279-6881 問市場處。' })], '不能寫電話號碼或電子信箱'],
    ['to 有全形的市話', [ds({ to: '2026 年改建，請打（０６）２７９６８８１。' })], '不能寫電話號碼或電子信箱'],
    ['to 有手機', [ds({ to: '2026 年改建，請洽 0912-345-678。' })], '不能寫電話號碼或電子信箱'],
    ['to 有信箱', [ds({ to: '2026 年改建，來信 market@example.org。' })], '不能寫電話號碼或電子信箱'],
    ['to 有網址', [ds({ to: '2026 年改建，見 https://www.example.org/1。' })], '不能寫網址'],
    ['to 有沒寫 https 的網址', [ds({ to: '2026 年改建，見 WWW.example.org。' })], '不能寫網址'],
    ['to 沒寫是哪一年的消息', [ds({ to: '市場正在改建，預計年底完工。' })], '要寫出是哪一年的消息'],
    ['to 寫民國年（場地頁一律西元）', [ds({ to: '市場正在改建，預計 116 年完工。' })], '要寫出是哪一年的消息'],
    ['沒有出處網址', [ds({ url: '' })], '.url 一定要有'],
    ['出處是 null', [ds({ url: null })], '.url 一定要有'],
    ['出處不是 https', [ds({ url: 'http://www.example.org/1' })], '.url 一定要有'],
    ['出處前後有空白', [ds({ url: ' https://www.example.org/1' })], '.url 一定要有'],
    ['沒有依據', [ds({ basis: ' ' })], 'basis 要寫簡介的依據'],
    ['依據太長', [ds({ basis: '字'.repeat(BUNDLE_LIMITS.basis + 1) })], 'basis 要寫簡介的依據'],
    ['不是陣列', ds(), `descriptions 要是 1–${BUNDLE_LIMITS.descriptions} 個簡介更新`],
    [
      `超過 ${BUNDLE_LIMITS.descriptions} 個場地`,
      Array.from({ length: BUNDLE_LIMITS.descriptions + 1 }, (_, i) => ds({ name: `場地${i}` })),
      `descriptions 要是 1–${BUNDLE_LIMITS.descriptions} 個簡介更新`,
    ],
  ])('%s：不產生', (_name, descriptions, expected) => {
    const problems = problemsOf(buildBundle(spec({ descriptions: descriptions as BundleDescription[] }), []));
    expect(problems.join('\n')).toContain(expected);
  });

  it('簡介的上限不超過 App「別名與簡介」的上限（1000 字）', () => {
    const rpc = readFileSync(join(ROOT, 'supabase/migrations/20261204000007_admin_venue_about.sql'), 'utf8');
    expect(rpc).toContain('char_length(v_description) > 1000');
    expect(BUNDLE_LIMITS.description).toBeLessThanOrEqual(1000);
  });
});

describe('地址改正（addresses）：搬家的場地、名冊地址不是場地所在，改成官方資料寫的地址', () => {
  it('只有地址改正的寫入包：沒有檔案也可以，欄位整理成固定順序', () => {
    const shuffled = { basis: '依據', to: '新竹縣芎林鄉文德一街8號', from: '新竹縣芎林鄉文仁街9號', district_code: '10004070', name: '乙市場' };
    const result = buildBundle(spec({ publish: false, addresses: [ad(), shuffled as unknown as BundleAddress] }), []);
    const b = okBundle(result);
    expect(b.files).toEqual([]);
    expect(b.addresses![1]).toEqual({
      name: '乙市場',
      district_code: '10004070',
      from: '新竹縣芎林鄉文仁街9號',
      to: '新竹縣芎林鄉文德一街8號',
      basis: '依據',
    });
    expect(Object.keys(b.addresses![1]!)).toEqual(['name', 'district_code', 'from', 'to', 'basis']);
    if (!result.ok) throw new Error('unreachable');
    expect(result.lines).toEqual(['地址改正：2 個場地']);
    expect(checkBundle(b, '20261209-test-bundle')).toEqual([]);
  });

  it('同名但不同區算不同場地；地址剛好 200 字可以；只差一個字也算要改', () => {
    expect(checkAddresses([ad(), ad({ district_code: '66000070' })])).toEqual([]);
    expect(checkAddresses([ad({ to: '字'.repeat(BUNDLE_LIMITS.address) })])).toEqual([]);
    expect(checkAddresses([ad({ from: '臺中市西屯區乙路二段189巷57號', to: '臺中市西屯區乙路二段189巷59號' })])).toEqual([]);
  });

  it.each<[string, unknown, string]>([
    ['多一個欄位', [{ ...ad(), note: 'x' }], '欄位要剛好是'],
    ['少了 from（一定要寫現在的地址：資料庫還是這個才改）', [{ name: '甲市場', district_code: '66000060', to: 'x', basis: 'y' }], '欄位要剛好是'],
    ['用 address 當欄位名稱', [{ name: '甲市場', district_code: '66000060', from: 'x', address: 'y', basis: 'z' }], '欄位要剛好是'],
    ['不是物件', ['甲市場'], '欄位要剛好是'],
    ['名稱是空的', [ad({ name: '' })], '.name 要是 1–'],
    ['名稱前後有空白', [ad({ name: '甲市場 ' })], '前後不能有空白'],
    ['名稱太長', [ad({ name: '字'.repeat(BUNDLE_LIMITS.name + 1) })], '.name 要是 1–'],
    ['行政區代碼不是 8 碼', [ad({ district_code: '66000' })], 'district_code 要是 8 碼'],
    ['行政區代碼是數字', [ad({ district_code: 66000060 })], 'district_code 要是 8 碼'],
    ['同一個場地兩項（臺／台算同一個）', [ad({ name: '臺中市場' }), ad({ name: '台中市場', to: '臺中市西屯區丙路1號' })], '重複了'],
    ['from 是空的（沒有地址的場地不能用只改錯字補上）', [ad({ from: '' })], '.from 要是 1–'],
    ['from 是 null', [ad({ from: null })], '.from 要是 1–'],
    ['to 是空的（不能用來清空地址）', [ad({ to: '' })], '.to 要是 1–'],
    ['to 前後有空白', [ad({ to: '臺中市西屯區乙路二段189巷57號 ' })], '.to 要是 1–'],
    ['to 前面有全形空白', [ad({ to: '　臺中市西屯區乙路二段189巷57號' })], '.to 要是 1–'],
    ['from 後面有換行', [ad({ from: '臺中市北屯區甲街24巷48號\n' })], '.from 要是 1–'],
    ['to 中間有換行', [ad({ to: '臺中市西屯區\n乙路二段189巷57號' })], '.to 要是 1–'],
    ['to 中間有 tab', [ad({ to: '臺中市西屯區\t乙路二段189巷57號' })], '.to 要是 1–'],
    ['to 太長', [ad({ to: '字'.repeat(BUNDLE_LIMITS.address + 1) })], '.to 要是 1–'],
    ['to 不是文字', [ad({ to: 57 })], '.to 要是 1–'],
    ['from 和 to 一樣', [ad({ from: '臺中市西屯區乙路二段189巷57號' })], 'from 和 to 一樣'],
    ['from 和 to 只差臺／台', [ad({ from: '台中市西屯區乙路二段189巷57號' })], 'from 和 to 一樣'],
    ['from 和 to 只差全形數字與空白', [ad({ from: '臺中市西屯區乙路二段１８９巷５７號', to: '臺中市西屯區 乙路二段189巷57號' })], 'from 和 to 一樣'],
    ['沒有依據', [ad({ basis: '' })], 'basis 要寫地址的依據'],
    ['依據只有空白', [ad({ basis: '   ' })], 'basis 要寫地址的依據'],
    ['依據太長', [ad({ basis: '字'.repeat(BUNDLE_LIMITS.basis + 1) })], 'basis 要寫地址的依據'],
    ['不是陣列', ad(), `addresses 要是 1–${BUNDLE_LIMITS.addresses} 個地址改正`],
    [
      `超過 ${BUNDLE_LIMITS.addresses} 個場地`,
      Array.from({ length: BUNDLE_LIMITS.addresses + 1 }, (_, i) => ad({ name: `場地${i}` })),
      `addresses 要是 1–${BUNDLE_LIMITS.addresses} 個地址改正`,
    ],
  ])('%s：不產生', (_name, addresses, expected) => {
    const problems = problemsOf(buildBundle(spec({ addresses: addresses as BundleAddress[] }), []));
    expect(problems.join('\n')).toContain(expected);
  });

  it('地址的上限和 App「只改錯字（不算重新確認）」相同（200 字）', () => {
    const rpc = readFileSync(join(ROOT, 'supabase/migrations/20261204000003_venue_contact_phone.sql'), 'utf8');
    const fix = rpc.slice(rpc.indexOf('create or replace function public.admin_fix_venue_typo('));
    expect(fix.length).toBeLessThan(rpc.length);
    expect(fix).toContain(`if pg_catalog.char_length(v_address) > ${BUNDLE_LIMITS.address} then`);
    // 只改錯字不能新增或清空地址：from、to 都一定要有（checkAddresses 擋空的）
    expect(fix).toContain('只改錯字不能新增或清空地址');
  });
});

describe('歇業註記（closed_venues）：整個場地已經結束營業，標成「已歇業」', () => {
  it('只有歇業註記的寫入包：沒有檔案也可以，欄位（含來源的欄位）整理成固定順序', () => {
    const shuffled = {
      basis: '依據',
      source: { url: 'https://www.example.gov.tw/closed', publisher: null, title: '乙夜市停止營業公告', kind: 'official_site' },
      district_code: '64000010',
      name: '乙夜市',
    };
    const result = buildBundle(spec({ publish: false, closedVenues: [cl(), shuffled as unknown as BundleClosedVenue] }), []);
    const b = okBundle(result);
    expect(b.files).toEqual([]);
    expect(b.publish).toBe(false);
    expect(b.closed_venues![1]).toEqual({
      name: '乙夜市',
      district_code: '64000010',
      source: { kind: 'official_site', title: '乙夜市停止營業公告', publisher: null, url: 'https://www.example.gov.tw/closed' },
      basis: '依據',
    });
    expect(Object.keys(b.closed_venues![1]!)).toEqual(['name', 'district_code', 'source', 'basis']);
    expect(Object.keys(b.closed_venues![1]!.source)).toEqual(['kind', 'title', 'publisher', 'url']);
    if (!result.ok) throw new Error('unreachable');
    expect(result.lines).toEqual(['歇業註記：2 個場地']);
    expect(checkBundle(b, '20261209-test-bundle')).toEqual([]);
  });

  it('暫停營業、恢復營業（to）：欄位順序固定；沒寫 to 的照舊是已歇業、不會多出這個鍵；摘要三種分開寫', () => {
    const paused = { basis: '依據', to: 'temporarily_closed', source: cl().source, district_code: '10005050', name: '甲公有市場' };
    const resumed = { basis: '依據', source: cl().source, to: 'published', district_code: '10005050', name: '乙公有市場' };
    const result = buildBundle(
      spec({ publish: false, closedVenues: [cl(), paused, resumed, cl({ name: '丙夜市' })] as unknown as BundleClosedVenue[] }),
      [],
    );
    const b = okBundle(result);
    expect(b.closed_venues!.map((l) => l.to)).toEqual([undefined, 'temporarily_closed', 'published', undefined]);
    expect(Object.keys(b.closed_venues![1]!)).toEqual(['name', 'district_code', 'to', 'source', 'basis']);
    expect(Object.keys(b.closed_venues![0]!)).toEqual(['name', 'district_code', 'source', 'basis']);
    expect(checkBundle(JSON.parse(formatBundle(b)), '20261209-test-bundle')).toEqual([]);
    if (!result.ok) throw new Error('unreachable');
    expect(result.lines).toEqual(['歇業註記：2 個場地', '暫停營業：1 個場地', '恢復營業：1 個場地']);
    // 只有暫停的寫入包：不寫「歇業註記：0 個場地」
    const only = buildBundle(spec({ closedVenues: [paused] as unknown as BundleClosedVenue[] }), []);
    if (!only.ok) throw new Error('unreachable');
    expect(only.lines).toEqual(['暫停營業：1 個場地']);
  });

  it('四種來源都可以；同一篇報導可以標好幾個場地；同名但不同區算不同場地；長度剛好在上限可以', () => {
    const url = 'https://www.example.org/n';
    expect(
      checkClosedVenues([
        cl(),
        cl({ name: '乙夜市' }),
        cl({ district_code: '64000010' }),
        cl({ name: '丙市場', source: { kind: 'gov_open_data', title: '歇業市場清單', publisher: '屏東縣政府', url } }),
        cl({ name: '丁市場', source: { kind: 'official_site', title: '停止營業公告', publisher: null, url } }),
        cl({ name: '戊市場', source: { kind: 'organizer_notice', title: '管理委員會公告', publisher: null, url } }),
        cl({
          name: '字'.repeat(BUNDLE_LIMITS.name),
          source: {
            kind: 'news',
            title: '字'.repeat(BUNDLE_LIMITS.closedTitle),
            publisher: '字'.repeat(BUNDLE_LIMITS.closedPublisher),
            url,
          },
          basis: '字'.repeat(BUNDLE_LIMITS.basis),
        }),
      ]),
    ).toEqual([]);
  });

  it('新聞報導：歇業註記收（判斷現況）；招商、攤位清單、休市照樣不收（要照公告寫）', () => {
    const news = cl().source;
    expect(checkClosedVenues([cl({ source: news })])).toEqual([]);
    expect(checkRecruitments([rn({ source: news })]).join('\n')).toContain('source 不對');
    expect(checkStallLists([sl({ source: news })]).join('\n')).toContain('source 不對');
    expect(checkClosures([closureNotice({ source: news })]).join('\n')).toContain('source 不對');
  });

  it.each<[string, unknown, string]>([
    ['多一個欄位', [{ ...cl(), note: 'x' }], '欄位要剛好是 name、district_code、source、basis'],
    ['少了來源（一定要寫憑什麼說它歇業）', [{ name: '甲夜市', district_code: '10013010', basis: 'x' }], '欄位要剛好是'],
    ['暫停營業也要寫來源', [{ name: '甲夜市', district_code: '10013010', to: 'temporarily_closed', basis: 'x' }], '欄位要剛好是'],
    ['有 to 又多一個欄位', [{ ...cl({ to: 'published' }), note: 'x' }], '（暫停或恢復營業另加 to）'],
    ['to 寫已歇業（不用寫）', [cl({ to: 'permanently_closed' })], '.to 只能是 temporarily_closed（暫停營業）或 published（恢復營業）'],
    ['to 是空的', [cl({ to: null })], '.to 只能是 temporarily_closed'],
    ['to 不是文字', [cl({ to: ['published'] })], '.to 只能是 temporarily_closed'],
    ['to 是物件原型的名字', [cl({ to: 'constructor' })], '.to 只能是 temporarily_closed'],
    ['同一個場地又暫停又恢復', [cl({ to: 'temporarily_closed' }), cl({ to: 'published' })], '重複了（同一個場地只要標一次）'],
    ['不是物件', ['甲夜市'], '欄位要剛好是'],
    ['名稱是空的', [cl({ name: '' })], '.name 要是 1–'],
    ['名稱前後有空白', [cl({ name: ' 甲夜市' })], '前後不能有空白'],
    ['名稱太長', [cl({ name: '字'.repeat(BUNDLE_LIMITS.name + 1) })], '.name 要是 1–'],
    ['行政區代碼不是 8 碼', [cl({ district_code: '10013' })], 'district_code 要是 8 碼'],
    ['行政區代碼是數字', [cl({ district_code: 10013010 })], 'district_code 要是 8 碼'],
    ['同一個場地標兩次（臺／台算同一個）', [cl({ name: '臺東夜市' }), cl({ name: '台東夜市' })], '重複了（同一個場地只要標一次）'],
    ['來源不是物件', [cl({ source: 'https://news.example.org/closed/1' })], '.source 的欄位要剛好是 kind、title、publisher、url'],
    ['來源多一個欄位', [clSource({ license: 'fact_only' } as never)], '.source 的欄位要剛好是'],
    ['來源種類不收（社群貼文）', [clSource({ kind: 'official_social' })], '.source.kind 要是 gov_open_data、official_site、organizer_notice、news'],
    ['來源種類是物件原型的名字', [clSource({ kind: 'constructor' })], '.source.kind 要是'],
    ['來源沒有標題', [clSource({ title: '' })], '.source.title 要是 1–'],
    ['來源的標題前後有空白', [clSource({ title: '甲夜市走入歷史 ' })], '.source.title 要是 1–'],
    ['來源的標題有換行', [clSource({ title: '甲夜市\n走入歷史' })], '.source.title 要是 1–'],
    ['來源的標題太長', [clSource({ title: '字'.repeat(BUNDLE_LIMITS.closedTitle + 1) })], '.source.title 要是 1–'],
    ['媒體是空字串（沒有要寫 null）', [clSource({ publisher: '' })], '.source.publisher 要是 1–'],
    ['媒體名稱太長', [clSource({ publisher: '字'.repeat(BUNDLE_LIMITS.closedPublisher + 1) })], '.source.publisher 要是 1–'],
    ['新聞沒有寫是哪一家媒體', [clSource({ publisher: null })], '新聞報導要寫是哪一家媒體'],
    ['政府開放資料沒有寫發布機關', [clSource({ kind: 'gov_open_data', publisher: null })], '政府開放資料要寫發布機關'],
    ['沒有網址', [clSource({ url: null })], '.source.url 一定要有'],
    ['網址是空字串', [clSource({ url: '' })], '.source.url 一定要有'],
    ['網址是 http', [clSource({ url: 'http://news.example.org/closed/1' })], '.source.url 一定要有'],
    ['網址前面有空白', [clSource({ url: ' https://news.example.org/closed/1' })], '.source.url 一定要有'],
    ['網址帶帳號密碼', [clSource({ url: 'https://user:pw@news.example.org/closed/1' })], '.source.url 一定要有'],
    ['沒有依據', [cl({ basis: '' })], 'basis 要寫歇業的依據'],
    ['依據只有空白', [cl({ basis: '   ' })], 'basis 要寫歇業的依據'],
    ['依據太長', [cl({ basis: '字'.repeat(BUNDLE_LIMITS.basis + 1) })], 'basis 要寫歇業的依據'],
    ['不是陣列', cl(), `closed_venues 要是 1–${BUNDLE_LIMITS.closedVenues} 個歇業註記`],
    [
      `超過 ${BUNDLE_LIMITS.closedVenues} 個場地`,
      Array.from({ length: BUNDLE_LIMITS.closedVenues + 1 }, (_, i) => cl({ name: `場地${i}` })),
      `closed_venues 要是 1–${BUNDLE_LIMITS.closedVenues} 個歇業註記`,
    ],
  ])('%s：不產生', (_name, closedVenues, expected) => {
    const problems = problemsOf(buildBundle(spec({ closedVenues: closedVenues as BundleClosedVenue[] }), []));
    expect(problems.join('\n')).toContain(expected);
  });

  it.each([
    ['admin_mark_venue_closed', '20261224000001_admin_mark_venue_closed.sql', /set status = '([a-z_]+)'/g, ['permanently_closed']],
    // 暫停是 true、恢復是 false；沒有第三種
    ['admin_mark_venue_paused', '20261226000007_admin_mark_venue_paused.sql', /'([a-z_]+)'::public\.venue_status/g, ['temporarily_closed', 'published']],
  ])('來源的種類、長度和伺服器的 %s 相同', (_fn, migration, statusRe, statuses) => {
    const rpc = readFileSync(join(ROOT, 'supabase/migrations', migration), 'utf8');
    // case 裡列的每一種來源（順序也相同）；ClosedSourceKind 多一種或少一種，這裡會對不上
    const kinds: ClosedSourceKind[] = ['gov_open_data', 'official_site', 'organizer_notice', 'news'];
    const block = rpc.slice(rpc.indexOf("v_kind := case p_source ->> 'kind'"), rpc.indexOf('if v_kind is null then'));
    expect([...block.matchAll(/when '([a-z_]+)' then '\1'::public\.source_kind/g)].map((m) => m[1])).toEqual(kinds);
    for (const kind of kinds) expect(checkClosedVenues([clSource({ kind })])).toEqual([]);
    expect(rpc).toContain(`char_length(v_title) > ${BUNDLE_LIMITS.closedTitle}`);
    expect(rpc).toContain(`char_length(v_publisher) > ${BUNDLE_LIMITS.closedPublisher}`);
    // 各自只會寫成自己的那幾種狀態
    expect([...rpc.matchAll(statusRe)].map((m) => m[1])).toEqual(statuses);
  });

  it('to 收的狀態就是伺服器另外兩種營業狀態（暫停、恢復營業）', () => {
    const targets: ClosedVenueTarget[] = ['temporarily_closed', 'published'];
    for (const to of targets) expect(checkClosedVenues([cl({ to })])).toEqual([]);
    const sql = readFileSync(join(ROOT, 'scripts/data/apply-bundles.sql'), 'utf8');
    expect(sql).toContain(`f ->> 'to' in (${targets.map((t) => `'${t}'`).join(', ')})`);
  });
});

describe('管理單位與電話（contacts）：把場地空白的管理單位、電話補上', () => {
  it('只有管理單位與電話的寫入包：沒有檔案也可以，欄位整理成固定順序；摘要寫幾個有電話', () => {
    const shuffled = {
      basis: '依據',
      url: 'https://www.example.gov.tw/market',
      contact_phone: null,
      manager_org: '高雄市政府經濟發展局市場管理處',
      district_code: '64000010',
      name: '乙市場',
    };
    const result = buildBundle(spec({ publish: false, contacts: [ct(), shuffled as unknown as BundleContact] }), []);
    const b = okBundle(result);
    expect(b.files).toEqual([]);
    expect(b.publish).toBe(false);
    expect(b.contacts![1]).toEqual({
      name: '乙市場',
      district_code: '64000010',
      manager_org: '高雄市政府經濟發展局市場管理處',
      contact_phone: null,
      url: 'https://www.example.gov.tw/market',
      basis: '依據',
    });
    expect(Object.keys(b.contacts![1]!)).toEqual(['name', 'district_code', 'manager_org', 'contact_phone', 'url', 'basis']);
    if (!result.ok) throw new Error('unreachable');
    expect(result.lines).toEqual(['管理單位與電話：2 個場地（有電話 1）']);
    expect(checkBundle(b, '20261209-test-bundle')).toEqual([]);
  });

  it('改正之前寫錯的電話（from_phone）：欄位順序固定、摘要寫幾個；可以和補空白的放在同一包', () => {
    const fix = ct({ name: '乙市場', contact_phone: '03-954-5102', from_phone: '03-925-1000' });
    const result = buildBundle(spec({ publish: false, contacts: [ct(), fix] }), []);
    const b = okBundle(result);
    expect(Object.keys(b.contacts![1]!)).toEqual([
      'name', 'district_code', 'manager_org', 'contact_phone', 'from_phone', 'url', 'basis',
    ]);
    expect(b.contacts![1]!.from_phone).toBe('03-925-1000');
    expect(Object.keys(b.contacts![0]!)).not.toContain('from_phone');
    if (!result.ok) throw new Error('unreachable');
    expect(result.lines).toEqual(['管理單位與電話：2 個場地（有電話 2，其中改正寫錯的 1）']);
    expect(checkBundle(b, '20261209-test-bundle')).toEqual([]);
    // 寫錯的那一支可能是別的縣市的電話、有分機：和資料庫現在的一樣就可以
    expect(checkContacts([ct({ from_phone: '08-732-5598' })])).toEqual([]);
    expect(checkContacts([ct({ from_phone: '03-954-5102 轉 13' })])).toEqual([]);
  });

  it('同一個公所的電話可以給好幾個市場；同名但不同區算不同場地；有分機、免付費電話可以；長度剛好在界線可以', () => {
    expect(
      checkContacts([
        ct(),
        ct({ name: '乙市場' }),
        ct({ name: '丙市場', manager_org: ct().manager_org.replace('鎮', '鎮 ').trim() }),
        ct({ district_code: '10002010', manager_org: '宜蘭市公所', contact_phone: '03-932-5164' }),
        ct({ name: '丁市場', contact_phone: '03-954-5102 轉 123' }),
        ct({ name: '戊市場', contact_phone: '0800-123-456' }),
        ct({ name: '字'.repeat(BUNDLE_LIMITS.name), basis: '字'.repeat(BUNDLE_LIMITS.basis), contact_phone: null }),
        ct({ name: '己市場', manager_org: '所'.repeat(BUNDLE_LIMITS.managerOrg), contact_phone: null }),
        ct({ name: '庚市場', manager_org: '所'.repeat(BUNDLE_LIMITS.managerOrgMin), contact_phone: null }),
      ]),
    ).toEqual([]);
  });

  // [縣市代碼, 那個縣市的電話, 別的縣市或少打一碼的電話]
  const COUNTY_PHONES: readonly (readonly [string, readonly string[], readonly string[]])[] = [
    ['63000', ['02-2720-8889'], ['02-720-8889', '03-954-5102', '04-2222-3333']],
    ['65000', ['02-2960-3456'], ['02-960-3456', '03-332-2101']],
    ['10017', ['02-2420-1122'], ['03-932-5164']],
    ['68000', ['03-332-2101'], ['02-2720-8889', '03-3322-1011']],
    ['10004', ['03-551-8101'], ['037-322-150']],
    ['10018', ['03-521-6121'], ['04-722-2151']],
    ['10002', ['03-932-5164'], ['02-2720-8889']],
    ['10015', ['03-822-7171'], ['089-326-141']],
    ['10005', ['037-322-150', '04-2589-2101'], ['03-551-8101', '04-722-2151']],
    ['66000', ['04-2228-9111'], ['04-722-2151', '049-222-2106']],
    ['10007', ['04-722-2151', '049-252-2556'], ['04-2228-9111', '05-552-2000']],
    ['10008', ['049-222-2106'], ['04-722-2151', '04-2228-9111']],
    ['10009', ['05-552-2000'], ['06-299-1111']],
    ['10010', ['05-362-0123'], ['06-632-2231']],
    ['10020', ['05-225-4321'], ['07-799-5678']],
    ['67000', ['06-299-1111'], ['07-799-5678', '05-552-2000']],
    ['10016', ['06-927-4400'], ['07-799-5678']],
    ['64000', ['07-799-5678'], ['08-732-0415']],
    ['10013', ['08-732-0415'], ['089-326-141', '07-799-5678']],
    ['10014', ['089-326-141'], ['08-732-0415', '03-822-7171']],
    ['09020', ['082-318-823'], ['08-732-0415', '0836-22381']],
    ['09007', ['0836-22381'], ['082-318-823']],
  ];

  it.each(COUNTY_PHONES)('縣市 %s：電話的區碼與位數要對得上（抄錯列、少打一碼擋得住）', (county, good, bad) => {
    for (const phone of good) {
      expect([phone, checkContacts([ct({ district_code: `${county}010`, contact_phone: phone })])]).toEqual([phone, []]);
    }
    for (const phone of bad) {
      expect([phone, checkContacts([ct({ district_code: `${county}010`, contact_phone: phone })]).join('\n')]).toEqual([
        phone,
        expect.stringContaining('區碼或位數和場地的縣市對不上'),
      ]);
    }
  });

  it('上面列了全部 22 個縣市（種子資料有的每一個）', () => {
    const seed = readFileSync(join(ROOT, 'supabase/seed/01_admin_areas.sql'), 'utf8');
    const counties = [...seed.matchAll(/^ {2}\('(\d{5})', '[^']+', '[^']+', '[^']+', '[a-z]+'/gm)].map((m) => m[1]!);
    expect(counties).toHaveLength(22);
    expect(COUNTY_PHONES.map(([c]) => c).sort()).toEqual([...counties].sort());
  });

  it.each<[string, unknown, string]>([
    ['多一個欄位', [{ ...ct(), website_url: 'x' }], '欄位要剛好是 name、district_code、manager_org、contact_phone、url、basis'],
    ['少了電話的欄位（沒有電話要寫 null）', [{ ...ct(), contact_phone: undefined }].map((x) => JSON.parse(JSON.stringify(x))), '欄位要剛好是'],
    ['不是物件', ['甲市場'], '欄位要剛好是'],
    ['名稱是空的', [ct({ name: '' })], '.name 要是 1–'],
    ['行政區代碼不是 8 碼', [ct({ district_code: '10002' })], 'district_code 要是 8 碼'],
    ['同一個場地補兩次（臺／台算同一個）', [ct({ name: '臺中市場' }), ct({ name: '台中市場' })], '重複了（同一個場地只要補一次）'],
    ['沒有管理單位', [ct({ manager_org: null })], '.manager_org 要是管理單位的全名'],
    ['管理單位太短（像人名）', [ct({ manager_org: '王小明' })], '.manager_org 要是管理單位的全名'],
    ['管理單位只寫「市場處」，看不出是哪裡的', [ct({ manager_org: '市場處' })], '.manager_org 要是管理單位的全名'],
    ['管理單位前後有空白', [ct({ manager_org: '羅東鎮公所 ' })], '.manager_org 要是管理單位的全名'],
    ['管理單位有換行', [ct({ manager_org: '羅東鎮\n公所' })], '.manager_org 要是管理單位的全名'],
    ['管理單位太長', [ct({ manager_org: '所'.repeat(BUNDLE_LIMITS.managerOrg + 1) })], '.manager_org 要是管理單位的全名'],
    ['管理單位裡有電話', [ct({ manager_org: '羅東鎮公所 03-9545102' })], '不能寫電話號碼或電子信箱'],
    ['電話是空字串（沒有要寫 null）', [ct({ contact_phone: '' })], '.contact_phone 要是一支電話，沒有寫 null'],
    ['電話是數字', [ct({ contact_phone: 39545102 })], '.contact_phone 要是一支電話，沒有寫 null'],
    ['電話看不懂', [ct({ contact_phone: '請洽公所' })], '.contact_phone 不對：電話看不懂'],
    ['兩支電話', [ct({ contact_phone: '03-9545102、03-9545103' })], '.contact_phone 不對：電話只能填一支'],
    ['電話沒整理成統一寫法', [ct({ contact_phone: '(03)9545102' })], '.contact_phone 要寫成統一寫法「03-954-5102」'],
    ['手機', [ct({ contact_phone: '0912-345-678' })], '.contact_phone 不能是手機號碼'],
    ['改正電話：原本的是 null', [ct({ from_phone: null })], '.from_phone 要是之前寫錯的那一支電話'],
    ['改正電話：原本的是空字串', [ct({ from_phone: '' })], '.from_phone 要是之前寫錯的那一支電話'],
    ['改正電話：原本的看不懂', [ct({ from_phone: '請洽公所' })], '.from_phone 要是之前寫錯的那一支電話'],
    ['改正電話：原本的不是統一寫法（和資料庫對不上）', [ct({ from_phone: '(03)9251000' })], '.from_phone 要是之前寫錯的那一支電話'],
    ['改正電話：沒有寫正確的電話', [ct({ from_phone: '03-925-1000', contact_phone: null })], '.contact_phone 改正電話時一定要寫正確的電話'],
    ['改正電話：兩支一樣', [ct({ from_phone: '03-954-5102' })], '和 from_phone 一樣，沒有要改的'],
    ['改正電話：正確的是手機', [ct({ from_phone: '03-925-1000', contact_phone: '0912-345-678' })], '.contact_phone 不能是手機號碼'],
    ['改正電話：還多了別的欄位', [{ ...ct({ from_phone: '03-925-1000' }), website_url: 'x' }], '（改正之前寫錯的電話另加 from_phone）'],
    [
      '同一支電話寫成兩個單位（名單抄錯列）',
      [ct(), ct({ name: '乙市場', manager_org: '冬山鄉公所', district_code: '10002080' })],
      '和前面「羅東鎮公所」的電話一樣，管理單位卻寫「冬山鄉公所」',
    ],
    ['沒有出處網址', [ct({ url: null })], '.url 一定要有'],
    ['出處是 http', [ct({ url: 'http://data.gov.tw/dataset/42241' })], '.url 一定要有'],
    ['出處前面有空白', [ct({ url: ' https://data.gov.tw/dataset/42241' })], '.url 一定要有'],
    ['沒有依據', [ct({ basis: ' ' })], 'basis 要寫管理單位與電話的依據'],
    ['依據太長', [ct({ basis: '字'.repeat(BUNDLE_LIMITS.basis + 1) })], 'basis 要寫管理單位與電話的依據'],
    ['不是陣列', ct(), `contacts 要是 1–${BUNDLE_LIMITS.contacts} 個管理單位與電話`],
    [
      `超過 ${BUNDLE_LIMITS.contacts} 個場地`,
      Array.from({ length: BUNDLE_LIMITS.contacts + 1 }, (_, i) => ct({ name: `場地${i}` })),
      `contacts 要是 1–${BUNDLE_LIMITS.contacts} 個管理單位與電話`,
    ],
  ])('%s：不產生', (_name, contacts, expected) => {
    const problems = problemsOf(buildBundle(spec({ contacts: contacts as BundleContact[] }), []));
    expect(problems.join('\n')).toContain(expected);
  });

  it('臺／台、空白不同的同一個單位，共用電話不算抄錯列', () => {
    expect(
      checkContacts([
        ct({ district_code: '66000010', manager_org: '臺中市政府經濟發展局', contact_phone: '04-2228-9111' }),
        ct({ district_code: '66000020', manager_org: '台中市政府經濟發展局', contact_phone: '04-2228-9111' }),
      ]),
    ).toEqual([]);
  });

  it('同一個縣市政府的局處共用總機可以；別的縣市政府、公所、管理委員會寫了同一支就是抄錯列', () => {
    const taipei = (name: string, manager_org: string) =>
      ct({ name, district_code: '63000040', manager_org, contact_phone: '02-2720-8889' });
    expect(checkContacts([taipei('甲', '臺北市政府工務局水利工程處'), taipei('乙', '台北市政府產業發展局')])).toEqual([]);
    for (const org of ['新北市政府水利局', '臺北市中山區公所', '甲市場管理委員會', '臺北市市場處']) {
      expect(checkContacts([taipei('甲', '臺北市政府產業發展局'), taipei('乙', org)]).join('\n')).toContain('（抄錯列？）');
      expect(checkContacts([taipei('乙', org), taipei('甲', '臺北市政府產業發展局')]).join('\n')).toContain('（抄錯列？）');
    }
  });

  it('規則和伺服器的 admin_fill_venue_contact 相同：欄位、管理單位的長度、手機不收、只補空白的', () => {
    const rpc = readFileSync(join(ROOT, 'supabase/migrations/20261225000001_admin_fill_venue_contact.sql'), 'utf8');
    expect(rpc).toContain("where k not in ('manager_org', 'contact_phone')");
    expect(rpc).toContain(`char_length(v_org) > ${BUNDLE_LIMITS.managerOrg}`);
    expect(rpc).toContain("v_phone like '09%'");
    // 只寫這兩欄：可信度、確認時間、來源、狀態都不動（補的不是重新確認）
    const update = rpc.slice(rpc.indexOf('update public.venues'), rpc.indexOf('returning * into v_row'));
    expect([...update.matchAll(/^\s+(?:set )?([a-z_]+) = case/gm)].map((m) => m[1])).toEqual(['manager_org', 'contact_phone']);
    expect(update).not.toMatch(/verif|source_id|status/);
  });

  it('改正寫錯的電話：伺服器只改電話這一欄，現在的電話要剛好是寫錯的那一支、手機不收', () => {
    const rpc = readFileSync(join(ROOT, 'supabase/migrations/20261225000004_admin_correct_venue_phone.sql'), 'utf8');
    expect(rpc).toContain("v_to like '09%'");
    expect(rpc).toContain('v_old.contact_phone is distinct from v_from');
    expect([...rpc.matchAll(/^ {2}update public\.venues set (.+) where id = p_venue_id/gm)].map((m) => m[1])).toEqual(['contact_phone = v_to']);
  });
});

describe('攤位費方案結束（fee_ends）：空攤表換新版時，把之前寫入包寫的舊方案結束', () => {
  it('只有攤位費方案結束的寫入包：沒有檔案也可以，欄位整理成固定順序', () => {
    const shuffled = {
      reason: '租出去了',
      goods_scope: 'any',
      plan_label: '1 樓攤位',
      district_code: '64000010',
      name: '乙市場',
    };
    const result = buildBundle(spec({ publish: false, feeEnds: [fe(), shuffled as unknown as BundleFeeEnd] }), []);
    const b = okBundle(result);
    expect(b.files).toEqual([]);
    expect(b.publish).toBe(false);
    expect(b.fee_ends![1]).toEqual({
      name: '乙市場',
      district_code: '64000010',
      plan_label: '1 樓攤位',
      goods_scope: 'any',
      reason: '租出去了',
    });
    expect(Object.keys(b.fee_ends![1]!)).toEqual(['name', 'district_code', 'plan_label', 'goods_scope', 'reason']);
    if (!result.ok) throw new Error('unreachable');
    expect(result.lines).toEqual(['攤位費方案結束：2 個方案']);
    expect(checkBundle(b, '20261209-test-bundle')).toEqual([]);
  });

  it('同一個場地的不同方案、同名但品項範圍不同、同名但不同區都算不同方案；長度剛好在上限可以', () => {
    expect(
      checkFeeEnds([
        fe(),
        fe({ plan_label: '空攤配租（4 年，限特定身分）' }),
        fe({ goods_scope: 'food' }),
        fe({ district_code: '63000070' }),
        fe({ name: '字'.repeat(BUNDLE_LIMITS.name) }),
        fe({ plan_label: '字'.repeat(FEE_PLAN_LIMITS.planLabel) }),
        fe({ name: '乙市場', reason: '字'.repeat(BUNDLE_LIMITS.reason) }),
      ]),
    ).toEqual([]);
  });

  it('品項範圍的代碼＝App 的選項＝資料庫 enum', () => {
    const mig = readFileSync(join(ROOT, 'supabase/migrations/20261130000006_fees_recruitments.sql'), 'utf8');
    const m = /create type public\.goods_scope as enum \(([^)]+)\);/.exec(mig);
    expect([...(m?.[1] ?? '').matchAll(/'([a-z_]+)'/g)].map((x) => x[1])).toEqual([...GOODS_SCOPE_ORDER]);
    expect(checkFeeEnds(GOODS_SCOPE_ORDER.map((s) => fe({ goods_scope: s })))).toEqual([]);
  });

  it.each<[string, unknown, string]>([
    ['多一個欄位（例：結束日，一律有效到昨天）', [{ ...fe(), valid_until: '2027-01-01' }], '欄位要剛好是 name、district_code、plan_label、goods_scope、reason'],
    ['少一個欄位（沒寫品項範圍會找錯方案）', [{ name: '甲市場', district_code: '63000080', plan_label: 'x', reason: 'y' }], '欄位要剛好是'],
    ['不是物件', ['甲市場'], '欄位要剛好是'],
    ['名稱前後有空白（要和資料庫一字不差）', [fe({ name: ' 甲市場' })], '前後不能有空白'],
    ['名稱空白', [fe({ name: '' })], '.name 要是'],
    ['名稱太長', [fe({ name: '字'.repeat(BUNDLE_LIMITS.name + 1) })], '.name 要是'],
    ['行政區代碼不是 8 碼', [fe({ district_code: '63000' })], 'district_code 要是 8 碼'],
    ['方案名稱是空的', [fe({ plan_label: '' })], '.plan_label 要是'],
    ['方案名稱前後有空白', [fe({ plan_label: '1 樓攤位 ' })], '.plan_label 要是'],
    ['方案名稱太長', [fe({ plan_label: '字'.repeat(FEE_PLAN_LIMITS.planLabel + 1) })], '.plan_label 要是'],
    ['方案名稱有換行', [fe({ plan_label: '1 樓\n攤位' })], '.plan_label 要是'],
    ['方案名稱是 null', [fe({ plan_label: null })], '.plan_label 要是'],
    ['品項範圍寫中文（要用代碼）', [fe({ goods_scope: '其他' })], '.goods_scope 要是品項範圍的代碼（any、food、non_food、drink、other）'],
    ['品項範圍是 null', [fe({ goods_scope: null })], '.goods_scope 要是'],
    ['沒有原因', [fe({ reason: ' ' })], 'reason 要寫結束原因'],
    ['原因太長', [fe({ reason: '字'.repeat(BUNDLE_LIMITS.reason + 1) })], 'reason 要寫結束原因'],
    [
      '同一個方案結束兩次（臺／台算同一個場地）',
      [fe({ name: '臺北市場' }), fe({ name: '台北市場', reason: '另一個原因' })],
      '重複了（同一個方案只能結束一次）',
    ],
    ['不是陣列', fe(), `fee_ends 要是 1–${BUNDLE_LIMITS.feeEnds} 個攤位費方案結束`],
    [
      `超過 ${BUNDLE_LIMITS.feeEnds} 個`,
      Array.from({ length: BUNDLE_LIMITS.feeEnds + 1 }, (_, i) => fe({ name: `場地${i}` })),
      `fee_ends 要是 1–${BUNDLE_LIMITS.feeEnds} 個攤位費方案結束`,
    ],
  ])('%s：不產生', (_name, feeEnds, expected) => {
    const problems = problemsOf(buildBundle(spec({ feeEnds: feeEnds as BundleFeeEnd[] }), []));
    expect(problems.join('\n')).toContain(expected);
  });

  it('規則和伺服器的 admin_end_fee_plan 相同：只動待驗證、沒改過的；內容與費用項目不動，只改期間或軟刪除', () => {
    const rpc = readFileSync(join(ROOT, 'supabase/migrations/20261225000002_bundle_updates.sql'), 'utf8');
    const body = rpc.slice(
      rpc.indexOf('create or replace function public.admin_end_fee_plan('),
      rpc.indexOf('revoke all on function public.admin_end_fee_plan('),
    );
    expect(body).toContain("verification_level <> 'unverified'");
    const updates = [...body.matchAll(/update public\.([a-z_]+)\s+set ([\s\S]*?)\s+where/g)];
    expect(updates.map((m) => m[1])).toEqual(['stall_fee_plans', 'stall_fee_plans']);
    const columns = updates.flatMap((m) => [...m[2]!.matchAll(/([a-z_]+) = /g)].map((x) => x[1]));
    expect([...new Set(columns)].sort()).toEqual(['deleted_at', 'deleted_reason', 'valid_during']);
  });
});

/** 攤位清單裡的一個場地（逐攤清單：3 攤、沒寫空攤） */
function slv(over: Partial<Record<keyof BundleStallListVenue, unknown>> = {}): BundleStallListVenue {
  return {
    name: '甲夜市',
    district_code: '67000010',
    total_stalls: 3,
    vacant_stalls: null,
    items: [
      ['地瓜球', 2],
      ['雞排', 1],
    ],
    ...over,
  } as BundleStallListVenue;
}

/** 攤位清單的一組（一份資料集） */
function sl(over: Partial<Record<keyof BundleStallList, unknown>> = {}): BundleStallList {
  return {
    source: {
      kind: 'gov_open_data',
      title: '測試夜市攤位營業項目',
      publisher: '臺南市政府',
      url: 'https://data.gov.tw/dataset/128848',
    },
    kind: 'items',
    is_complete: true,
    as_of: '2026-06-30',
    venues: [slv()],
    ...over,
  } as BundleStallList;
}

describe('攤位清單（stall_lists）：每個場地的攤位賣什麼（逐攤營業項目或分類攤數），給「我要賣什麼」查詢用', () => {
  it('只有攤位清單的寫入包：沒有檔案也可以，欄位整理成固定順序', () => {
    const shuffledVenue = { items: [['蔬菜', 12]], vacant_stalls: 3, total_stalls: 40, district_code: '63000020', name: '乙市場' };
    const shuffled = {
      venues: [shuffledVenue],
      as_of: '2025-12-31',
      is_complete: true,
      kind: 'categories',
      source: { url: 'https://data.gov.tw/dataset/130555', publisher: '臺北市市場處', title: '臺北市市場攤位數', kind: 'gov_open_data' },
    };
    const result = buildBundle(
      spec({ publish: false, stallLists: [sl({ venues: [slv(), slv({ name: '丙夜市' })] }), shuffled as unknown as BundleStallList] }),
      [],
    );
    const b = okBundle(result);
    expect(b.files).toEqual([]);
    expect(Object.keys(b.stall_lists![1]!)).toEqual(['source', 'kind', 'is_complete', 'as_of', 'venues']);
    expect(Object.keys(b.stall_lists![1]!.source)).toEqual(['kind', 'title', 'publisher', 'url']);
    expect(Object.keys(b.stall_lists![1]!.venues[0]!)).toEqual(['name', 'district_code', 'total_stalls', 'vacant_stalls', 'items']);
    expect(b.stall_lists![1]!.venues[0]).toEqual({
      name: '乙市場',
      district_code: '63000020',
      total_stalls: 40,
      vacant_stalls: 3,
      items: [['蔬菜', 12]],
    });
    if (!result.ok) throw new Error('unreachable');
    expect(result.lines).toEqual(['攤位清單：2 份資料集、3 個場地']);
    expect(checkBundle(b, '20261209-test-bundle')).toEqual([]);
  });

  it('種類只有逐攤營業項目、分類攤數兩種（和資料庫 stall_list_kind 相同）', () => {
    expect([...STALL_LIST_KINDS]).toEqual(['items', 'categories']);
    const mig = readFileSync(join(ROOT, 'supabase/migrations/20261211000002_venue_stall_lists.sql'), 'utf8');
    expect(mig).toContain("create type public.stall_list_kind as enum ('items', 'categories');");
  });

  it('可以：分類攤數比總攤數少（有些攤沒有分類）、空攤 0、資料日期就是產生日期、上限剛好', () => {
    expect(checkStallLists([sl({ kind: 'categories', venues: [slv({ total_stalls: 40, vacant_stalls: 0 })] })])).toEqual([]);
    expect(checkStallLists([sl({ as_of: TODAY })], TODAY)).toEqual([]);
    expect(checkStallLists([sl({ as_of: '2024-02-29' })])).toEqual([]);
    const max = BUNDLE_LIMITS.stalls;
    expect(checkStallLists([sl({ venues: [slv({ total_stalls: max, vacant_stalls: max, items: [['字'.repeat(BUNDLE_LIMITS.stallLabel), max]] })] })])).toEqual([]);
    const many = Array.from({ length: BUNDLE_LIMITS.stallItems }, (_, i) => [`品項${i}`, 1]);
    expect(checkStallLists([sl({ venues: [slv({ total_stalls: many.length, items: many })] })])).toEqual([]);
    const venues = Array.from({ length: BUNDLE_LIMITS.stallListVenues }, (_, i) => slv({ name: `場地${i}` }));
    expect(checkStallLists([sl({ venues })])).toEqual([]);
  });

  it('同一個場地可以出現在不同資料集（網址不同）；同名不同區算不同場地', () => {
    const other = sl({ source: { kind: 'official_site', title: '甲夜市自治會攤位表', publisher: null, url: 'https://example.org/a' } });
    expect(checkStallLists([sl(), other])).toEqual([]);
    expect(checkStallLists([sl({ venues: [slv(), slv({ district_code: '67000020' })] })])).toEqual([]);
  });

  it.each<[string, unknown, string]>([
    ['不是陣列', sl(), `stall_lists 要是 1–${BUNDLE_LIMITS.stallLists} 組攤位清單`],
    [
      `超過 ${BUNDLE_LIMITS.stallLists} 組`,
      Array.from({ length: BUNDLE_LIMITS.stallLists + 1 }, (_, i) =>
        sl({ source: { kind: 'gov_open_data', title: 't', publisher: 'p', url: `https://data.gov.tw/dataset/${i}` } }),
      ),
      `stall_lists 要是 1–${BUNDLE_LIMITS.stallLists} 組攤位清單`,
    ],
    ['一組多一個欄位', [{ ...sl(), note: 'x' }], '的欄位要剛好是 source、kind、is_complete、as_of、venues'],
    ['來源少欄位', [sl({ source: { kind: 'gov_open_data', title: 'x', publisher: 'y' } })], '.source 的欄位要剛好是'],
    ['來源類型是其他（直接寫入不收）', [sl({ source: { kind: 'other', title: 'x', publisher: null, url: 'https://a.org' } })], '直接寫入只收'],
    [
      '主辦單位公告沒附網址（App 放行、直接寫入不行）',
      [sl({ source: { kind: 'organizer_notice', title: 'x', publisher: null, url: null } })],
      '一定要附網址',
    ],
    ['來源網址不是 https', [sl({ source: { kind: 'gov_open_data', title: 'x', publisher: 'y', url: 'http://data.gov.tw/x' } })], '.source 不對'],
    ['政府開放資料沒寫發布機關', [sl({ source: { kind: 'gov_open_data', title: 'x', publisher: null, url: 'https://data.gov.tw/x' } })], '.source 不對'],
    ['來源名稱前後有空白', [sl({ source: { kind: 'gov_open_data', title: ' x', publisher: 'y', url: 'https://data.gov.tw/x' } })], '整理好的樣子'],
    ['沒有發布單位寫成空字串（要寫 null）', [sl({ source: { kind: 'official_site', title: 'x', publisher: '', url: 'https://a.org' } })], '整理好的樣子'],
    ['兩組是同一份資料集（網址相同：同一個場地會被寫兩次）', [sl(), sl({ venues: [slv({ name: '乙夜市' })] })], '和前面的組重複了'],
    ['種類不對', [sl({ kind: 'stalls' })], 'kind 要是 items（逐攤營業項目）或 categories（分類攤數）'],
    ['is_complete 不是布林', [sl({ is_complete: 'true' })], 'is_complete 要是 true 或 false'],
    ['資料日期格式不對', [sl({ as_of: '2026/06/30' })], 'as_of 要是真的日期'],
    ['資料日期沒有這一天', [sl({ as_of: '2026-02-30' })], 'as_of 要是真的日期'],
    ['資料日期年份太早（資料庫只收 2000 年以後）', [sl({ as_of: '1999-12-31' })], 'as_of 要是真的日期'],
    ['資料日期比產生日期晚', [sl({ as_of: '2026-12-10' })], '比產生日期 2026-12-09 晚'],
    ['venues 是空的', [sl({ venues: [] })], `venues 要是 1–${BUNDLE_LIMITS.stallListVenues} 個場地`],
    [
      `venues 超過 ${BUNDLE_LIMITS.stallListVenues} 個`,
      [sl({ venues: Array.from({ length: BUNDLE_LIMITS.stallListVenues + 1 }, (_, i) => slv({ name: `場地${i}` })) })],
      `venues 要是 1–${BUNDLE_LIMITS.stallListVenues} 個場地`,
    ],
    ['場地多一個欄位（例：攤號）', [sl({ venues: [{ ...slv(), stall_no: 'A01' }] })], 'venues[0] 的欄位要剛好是'],
    ['場地沒有 vacant_stalls（沒寫要寫 null）', [sl({ venues: [{ name: '甲夜市', district_code: '67000010', total_stalls: 3, items: [['地瓜球', 3]] }] })], 'venues[0] 的欄位要剛好是'],
    ['場地名稱前後有空白', [sl({ venues: [slv({ name: '甲夜市 ' })] })], '前後不能有空白'],
    ['行政區代碼不是 8 碼', [sl({ venues: [slv({ district_code: '67000' })] })], 'district_code 要是 8 碼'],
    ['同一組裡同一個場地兩次（臺／台算同一個）', [sl({ venues: [slv({ name: '臺南夜市' }), slv({ name: '台南夜市' })] })], '同一份資料集裡一個場地只有一份清單'],
    ['總攤數是 0', [sl({ venues: [slv({ total_stalls: 0 })] })], `total_stalls 要是 1–${BUNDLE_LIMITS.stalls} 的整數`],
    ['總攤數是小數', [sl({ venues: [slv({ total_stalls: 2.5 })] })], 'total_stalls 要是'],
    ['總攤數超過上限', [sl({ venues: [slv({ total_stalls: BUNDLE_LIMITS.stalls + 1 })] })], 'total_stalls 要是'],
    ['空攤數是負數', [sl({ venues: [slv({ vacant_stalls: -1 })] })], `vacant_stalls 要是 0–${BUNDLE_LIMITS.stalls} 的整數`],
    ['空攤數是文字', [sl({ venues: [slv({ vacant_stalls: '1' })] })], 'vacant_stalls 要是'],
    ['營業項目是空的', [sl({ venues: [slv({ items: [] })] })], `items 要是 1–${BUNDLE_LIMITS.stallItems} 種營業項目`],
    [
      `營業項目超過 ${BUNDLE_LIMITS.stallItems} 種`,
      [sl({ venues: [slv({ total_stalls: 1001, items: Array.from({ length: BUNDLE_LIMITS.stallItems + 1 }, (_, i) => [`品項${i}`, 1]) })] })],
      `items 要是 1–${BUNDLE_LIMITS.stallItems} 種營業項目`,
    ],
    ['營業項目少了攤數', [sl({ venues: [slv({ items: [['地瓜球']] })] })], '要寫成 ["營業項目", 攤數]'],
    ['攤數是 0', [sl({ venues: [slv({ items: [['地瓜球', 0]] })] })], '要寫成 ["營業項目", 攤數]'],
    ['攤數是文字', [sl({ venues: [slv({ items: [['地瓜球', '3']] })] })], '要寫成 ["營業項目", 攤數]'],
    ['營業項目寫成物件', [sl({ venues: [slv({ items: [{ label: '地瓜球', count: 3 }] })] })], '要寫成 ["營業項目", 攤數]'],
    ['營業項目前後有空白', [sl({ venues: [slv({ items: [[' 地瓜球', 2], ['雞排', 1]] })] })], '前後不能有空白'],
    ['營業項目前面有全形空白', [sl({ venues: [slv({ items: [['　地瓜球', 2], ['雞排', 1]] })] })], '前後不能有空白'],
    ['營業項目超過 40 字', [sl({ venues: [slv({ items: [['字'.repeat(BUNDLE_LIMITS.stallLabel + 1), 3]] })] })], `要 1–${BUNDLE_LIMITS.stallLabel} 個字`],
    ['營業項目有換行', [sl({ venues: [slv({ items: [['地瓜\n球', 3]] })] })], '控制字元'],
    ['營業項目有行分隔符（U+2028）', [sl({ venues: [slv({ items: [['地瓜 球', 3]] })] })], '控制字元'],
    ['營業項目只有標點', [sl({ venues: [slv({ items: [['（）', 3]] })] })], '只有標點或空白'],
    ['營業項目重複（臺／台）', [sl({ venues: [slv({ total_stalls: 2, items: [['臺式香腸', 1], ['台式香腸', 1]] })] })], '要合併成一項'],
    ['營業項目重複（全形／半形、大小寫）', [sl({ venues: [slv({ total_stalls: 2, items: [['ＱＱ蛋', 1], ['qq蛋', 1]] })] })], '要合併成一項'],
    ['營業項目重複（只差空白標點）', [sl({ venues: [slv({ total_stalls: 2, items: [['地瓜球', 1], ['地瓜 球', 1]] })] })], '要合併成一項'],
    ['逐攤清單的總攤數不等於加總', [sl({ venues: [slv({ total_stalls: 4 })] })], '要等於各項攤數加總（3）'],
    ['分類攤數的加總比總攤數多', [sl({ kind: 'categories', venues: [slv({ total_stalls: 2 })] })], '各分類攤數加總（3）比 total_stalls（2）多'],
  ])('%s：不產生', (_name, lists, expected) => {
    const problems = problemsOf(buildBundle(spec({ stallLists: lists as BundleStallList[] }), []));
    expect(problems.join('\n')).toContain(expected);
  });

  it('上限、攤數規則和資料庫的 admin_put_stall_lists 相同', () => {
    const mig = readFileSync(join(ROOT, 'supabase/migrations/20261211000002_venue_stall_lists.sql'), 'utf8');
    expect(mig).toContain(`if v_n < 1 or v_n > ${BUNDLE_LIMITS.stallListVenues} then`);
    expect(mig).toContain(`if v_m < 1 or v_m > ${BUNDLE_LIMITS.stallItems} then`);
    expect(mig).toContain(`label text not null check (char_length(label) between 1 and ${BUNDLE_LIMITS.stallLabel}`);
    expect(mig).toContain(`total_stalls integer not null check (total_stalls between 1 and ${BUNDLE_LIMITS.stalls})`);
    expect(mig).toContain(`vacant_stalls integer check (vacant_stalls between 0 and ${BUNDLE_LIMITS.stalls})`);
    expect(mig).toContain(`stall_count integer not null check (stall_count between 1 and ${BUNDLE_LIMITS.stalls})`);
    // 逐攤清單：總攤數＝加總；分類攤數：加總不能超過總攤數
    expect(mig).toContain("if v_list_kind = 'items' and v_sum <> v_total then");
    expect(mig).toContain("if v_list_kind = 'categories' and v_sum > v_total then");
    // 正規化後重複：伺服器用 normalize_zh（和 normalizeZh 同一套規則）
    expect(mig).toContain('group by public.normalize_zh(private.trim_ws(x.v ->> 0))');
  });
});

/** 招商內容（招商中：報名 12/4–12/21、標租 4 攤）；欄位順序和 App 送出的 RecruitmentPayload 相同 */
function rec(over: Partial<Record<keyof RecruitmentPayload, unknown>> = {}): RecruitmentPayload {
  return {
    status: 'open',
    apply_start: '2026-12-04',
    apply_end: '2026-12-21',
    deadline_taipei: null,
    result_announce_taipei: null,
    apply_method: 'other',
    apply_url: 'https://www.example.org/recruit/1',
    selection: 'tender',
    quota: 4,
    goods_restrictions: '以百貨、果菜、雜貨類為優',
    food_safety_req: null,
    required_documents: ['申請表暨營運規劃書', '身分證正反面影本'],
    contact_note: '送件：郵寄或親送市場處',
    ...over,
  } as RecruitmentPayload;
}

/** 招商裡的一個場地 */
function rv(over: Partial<Record<keyof BundleRecruitmentVenue, unknown>> = {}): BundleRecruitmentVenue {
  return { name: '甲市場', district_code: '65000020', recruitment: rec(), ...over } as BundleRecruitmentVenue;
}

/** 招商的一組（一份公告） */
function rn(over: Partial<Record<keyof BundleRecruitmentNotice, unknown>> = {}): BundleRecruitmentNotice {
  return {
    source: {
      kind: 'official_site',
      title: '115年12月市場攤位招商公告',
      publisher: '新北市政府市場處',
      url: 'https://www.example.org/recruit/1',
    },
    venues: [rv()],
    ...over,
  } as BundleRecruitmentNotice;
}

/** 只有一個場地、招商內容換掉一部分的一組 */
const rn1 = (over: Partial<Record<keyof RecruitmentPayload, unknown>>): BundleRecruitmentNotice[] => [
  rn({ venues: [rv({ recruitment: rec(over) })] }),
];

describe('招商（recruitments）：管理或主辦單位公告的攤位招商，寫進場地頁的「招商資訊」', () => {
  it('只有招商的寫入包：沒有檔案也可以，欄位整理成固定順序', () => {
    const shuffledRec = Object.fromEntries(Object.entries(rec()).reverse());
    const shuffled = {
      venues: [{ recruitment: shuffledRec, district_code: '65000150', name: '乙市場' }],
      source: { url: 'https://www.example.org/recruit/2', publisher: null, title: '乙市場攤位招商', kind: 'organizer_notice' },
    };
    const result = buildBundle(
      spec({
        publish: false,
        recruitments: [rn({ venues: [rv(), rv({ name: '丙市場' })] }), shuffled as unknown as BundleRecruitmentNotice],
      }),
      [],
    );
    const b = okBundle(result);
    expect(b.files).toEqual([]);
    const g = b.recruitments![1]!;
    expect(Object.keys(g)).toEqual(['source', 'venues']);
    expect(Object.keys(g.source)).toEqual(['kind', 'title', 'publisher', 'url']);
    expect(Object.keys(g.venues[0]!)).toEqual(['name', 'district_code', 'recruitment']);
    expect(Object.keys(g.venues[0]!.recruitment)).toEqual(Object.keys(rec()));
    expect(g.venues[0]).toEqual({ name: '乙市場', district_code: '65000150', recruitment: rec() });
    if (!result.ok) throw new Error('unreachable');
    expect(result.lines).toEqual(['招商：2 份公告、3 個場地']);
    expect(checkBundle(b, '20261209-test-bundle')).toEqual([]);
  });

  it('招商內容的欄位＝App 送出的欄位＝伺服器 parse_recruitment_input 收的欄位', () => {
    const mig = readFileSync(join(ROOT, 'supabase/migrations/20261203000005_admin_recruitments.sql'), 'utf8');
    const m = /v_allowed constant text\[\] := array\[([^\]]+)\]/.exec(mig);
    expect(m).not.toBeNull();
    const server = [...m![1]!.matchAll(/'([a-z_]+)'/g)].map((x) => x[1]!).sort();
    expect(server).toEqual(Object.keys(rec()).sort());
  });

  it('狀態、報名方式、甄選方式＝資料庫的 enum（寫入包用 App 的對照表檢查）', () => {
    const mig = readFileSync(join(ROOT, 'supabase/migrations/20261130000006_fees_recruitments.sql'), 'utf8');
    const enumOf = (name: string): string[] => {
      const m = new RegExp(`create type public\\.${name} as enum \\(([^)]+)\\);`).exec(mig);
      return m ? [...m[1]!.matchAll(/'([a-z_]+)'/g)].map((x) => x[1]!).sort() : [];
    };
    expect(Object.keys(STATUS_PRIORITY).sort()).toEqual(enumOf('recruitment_status'));
    expect(Object.keys(APPLY_METHOD_LABEL).sort()).toEqual(enumOf('apply_method'));
    expect(Object.keys(SELECTION_LABEL).sort()).toEqual(enumOf('selection_method'));
  });

  it('可以：結束日就是產生日期、常態招商、已截止、截止與結果公告時間、沒有的欄位寫 null、上限剛好、地址日期的數字', () => {
    const ok = (over: Partial<Record<keyof RecruitmentPayload, unknown>>) =>
      expect(checkRecruitments(rn1(over), TODAY)).toEqual([]);
    ok({ apply_end: TODAY });
    ok({ status: 'always_open', apply_start: null, apply_end: null });
    ok({ status: 'closed', apply_start: '2026-11-01', apply_end: '2026-11-30' });
    ok({ status: 'full', apply_start: '2026-11-20', apply_end: '2026-12-01' });
    ok({ deadline_taipei: '2026-12-21 17:00', result_announce_taipei: '2026-12-21 17:00' });
    ok({ deadline_taipei: '2026-12-21 00:00', result_announce_taipei: '2027-01-15 10:00' });
    ok({ apply_start: null });
    // 剛好一年後可以（再晚一天就是年份打錯）
    ok({ apply_end: '2027-12-09' });
    ok({
      status: 'not_announced',
      apply_start: null,
      apply_end: null,
      apply_method: null,
      apply_url: null,
      selection: null,
      quota: null,
      goods_restrictions: null,
      food_safety_req: null,
      required_documents: [],
      contact_note: null,
    });
    ok({
      quota: RECRUITMENT_LIMITS.quotaMax,
      goods_restrictions: '字'.repeat(RECRUITMENT_LIMITS.text),
      required_documents: Array.from({ length: RECRUITMENT_LIMITS.documents }, (_, i) =>
        `${i}${'字'.repeat(RECRUITMENT_LIMITS.document - String(i).length)}`,
      ),
    });
    ok({ quota: RECRUITMENT_LIMITS.quotaMin });
    // 地址的門牌、日期、名額的數字不是電話
    ok({ contact_note: '親送新莊區中正路176號9樓；預估2027/01/15公告審查結果；熟食8攤（明火區5、非明火區3）' });
    ok({ contact_note: '115年12月4日至12月21日（2026-12-04～2026-12-21）受理' });
    const venues = Array.from({ length: BUNDLE_LIMITS.recruitmentVenues }, (_, i) => rv({ name: `場地${i}` }));
    expect(checkRecruitments([rn({ venues })], TODAY)).toEqual([]);
  });

  it('同一個場地可以出現在不同公告（網址不同）；同名不同區算不同場地', () => {
    const other = rn({ source: { kind: 'organizer_notice', title: '甲市場自治會公告', publisher: null, url: 'https://example.org/a' } });
    expect(checkRecruitments([rn(), other], TODAY)).toEqual([]);
    expect(checkRecruitments([rn({ venues: [rv(), rv({ district_code: '65000150' })] })], TODAY)).toEqual([]);
  });

  it.each<[string, unknown, string]>([
    ['不是陣列', rn(), `recruitments 要是 1–${BUNDLE_LIMITS.recruitments} 份公告的招商`],
    [
      `超過 ${BUNDLE_LIMITS.recruitments} 份公告`,
      Array.from({ length: BUNDLE_LIMITS.recruitments + 1 }, (_, i) =>
        rn({ source: { kind: 'official_site', title: 't', publisher: null, url: `https://example.org/${i}` } }),
      ),
      `recruitments 要是 1–${BUNDLE_LIMITS.recruitments} 份公告的招商`,
    ],
    ['一組多一個欄位', [{ ...rn(), as_of: '2026-12-04' }], '的欄位要剛好是 source、venues'],
    ['來源類型是其他（直接寫入不收）', [rn({ source: { kind: 'other', title: 'x', publisher: null, url: 'https://a.org' } })], '直接寫入只收'],
    ['公告沒附網址', [rn({ source: { kind: 'organizer_notice', title: 'x', publisher: null, url: null } })], '一定要附網址'],
    ['來源名稱前後有空白', [rn({ source: { kind: 'official_site', title: ' x', publisher: null, url: 'https://a.org' } })], '整理好的樣子'],
    ['兩組是同一份公告（網址相同）', [rn(), rn({ venues: [rv({ name: '乙市場' })] })], '同一份公告的場地寫在同一組'],
    ['venues 是空的', [rn({ venues: [] })], `venues 要是 1–${BUNDLE_LIMITS.recruitmentVenues} 個場地`],
    [
      `venues 超過 ${BUNDLE_LIMITS.recruitmentVenues} 個`,
      [rn({ venues: Array.from({ length: BUNDLE_LIMITS.recruitmentVenues + 1 }, (_, i) => rv({ name: `場地${i}` })) })],
      `venues 要是 1–${BUNDLE_LIMITS.recruitmentVenues} 個場地`,
    ],
    ['場地多一個欄位（例：場地代碼）', [rn({ venues: [{ ...rv(), venue_id: 'x' }] })], 'venues[0] 的欄位要剛好是 name、district_code、recruitment'],
    ['場地名稱前後有空白', [rn({ venues: [rv({ name: '甲市場 ' })] })], '前後不能有空白'],
    ['行政區代碼不是 8 碼', [rn({ venues: [rv({ district_code: '65000' })] })], 'district_code 要是 8 碼'],
    ['同一份公告裡同一個場地兩次（臺／台算同一個）', [rn({ venues: [rv({ name: '臺北市場' }), rv({ name: '台北市場' })] })], '同一份公告裡一個場地只有一筆招商'],
    [
      '招商內容少一個欄位（沒有的要寫 null）',
      [rn({ venues: [rv({ recruitment: Object.fromEntries(Object.entries(rec()).filter(([k]) => k !== 'contact_note')) })] })],
      'recruitment 的欄位要剛好是',
    ],
    ['招商內容多一個欄位（例：承辦人）', [rn({ venues: [rv({ recruitment: { ...rec(), contact_person: '某小姐' } })] })], 'recruitment 的欄位要剛好是'],
    ['招商內容不是物件', [rn({ venues: [rv({ recruitment: 'open' })] })], 'recruitment 的欄位要剛好是'],
    ['狀態不對', rn1({ status: 'draft' }), '.status 要是'],
    ['報名開始日格式不對', rn1({ apply_start: '2026/12/04' }), 'apply_start 要是真的日期'],
    ['報名結束日沒有這一天', rn1({ apply_end: '2026-02-30' }), 'apply_end 要是真的日期'],
    ['結束日早於開始日', rn1({ apply_start: '2026-12-22' }), 'apply_end 不能早於 apply_start'],
    ['截止時間是 12 小時制', rn1({ deadline_taipei: '2026-12-21 5:00 PM' }), 'deadline_taipei 要寫成「2026-12-30 17:00」'],
    ['截止時間 24:00', rn1({ deadline_taipei: '2026-12-21 24:00' }), 'deadline_taipei 要寫成'],
    ['截止時間只有日期', rn1({ deadline_taipei: '2026-12-21' }), 'deadline_taipei 要寫成'],
    ['截止的日期和報名結束日不同', rn1({ deadline_taipei: '2026-12-20 17:00' }), '的日期要等於 apply_end'],
    ['有截止時間卻沒有報名結束日', rn1({ status: 'closed', apply_end: null, deadline_taipei: '2026-12-21 17:00' }), '的日期要等於 apply_end'],
    [
      '結果公告早於截止時間',
      rn1({ deadline_taipei: '2026-12-21 17:00', result_announce_taipei: '2026-12-21 16:59' }),
      '不能早於截止時間',
    ],
    ['結果公告早於報名開始日', rn1({ result_announce_taipei: '2026-12-01 10:00' }), '不能早於報名開始日'],
    ['常態招商寫了報名結束日', rn1({ status: 'always_open' }), '常態招商（always_open）沒有報名結束日'],
    ['招商中沒有報名結束日', rn1({ apply_end: null }), '招商中（open）一定要寫報名結束日'],
    ['招商中但已經截止了', rn1({ apply_start: '2026-11-01', apply_end: '2026-12-08' }), '比產生日期 2026-12-09 早'],
    ['日期在一年以後（年份打錯）', rn1({ apply_end: '2027-12-10' }), '在產生日期一年以後'],
    ['結果公告在一年以後', rn1({ result_announce_taipei: '2027-12-10 10:00' }), '在產生日期一年以後'],
    ['報名方式不對', rn1({ apply_method: 'mail' }), '.apply_method 要是'],
    ['甄選方式不對', rn1({ selection: 'auction' }), '.selection 要是'],
    ['報名網址不是 https', rn1({ apply_url: 'http://www.example.org/' }), '.apply_url 要是 https://'],
    ['報名網址有帳號密碼', rn1({ apply_url: 'https://user:pw@example.org/' }), '.apply_url 要是'],
    ['報名網址前面有空白', rn1({ apply_url: ' https://www.example.org/' }), '.apply_url 要是'],
    ['報名網址是空字串（沒有要寫 null）', rn1({ apply_url: '' }), '.apply_url 要是'],
    ['名額是 0', rn1({ quota: 0 }), `.quota 要是 ${RECRUITMENT_LIMITS.quotaMin}–${RECRUITMENT_LIMITS.quotaMax} 的整數`],
    ['名額是小數', rn1({ quota: 2.5 }), '.quota 要是'],
    ['名額是文字', rn1({ quota: '4' }), '.quota 要是'],
    ['名額超過上限', rn1({ quota: RECRUITMENT_LIMITS.quotaMax + 1 }), '.quota 要是'],
    ['品項限制前後有空白', rn1({ goods_restrictions: ' 以百貨類為優' }), `（品項限制）要 1–${RECRUITMENT_LIMITS.text} 個字`],
    ['聯絡說明是空字串（沒有要寫 null）', rn1({ contact_note: '' }), '（聯絡說明）要 1–'],
    ['食安要求超過上限', rn1({ food_safety_req: '字'.repeat(RECRUITMENT_LIMITS.text + 1) }), '（食安要求）要 1–'],
    ['聯絡說明有換行', rn1({ contact_note: '郵寄\n或親送' }), '控制字元'],
    ['聯絡說明有承辦人的市話分機', rn1({ contact_note: '請洽02-2276-5006分機123' }), '不能寫電話號碼或電子信箱'],
    ['聯絡說明有括號區碼的市話', rn1({ contact_note: '電話(02)29772735' }), '不能寫電話號碼或電子信箱'],
    ['聯絡說明有全形的手機號碼', rn1({ contact_note: '洽０９１２－３４５－６７８' }), '不能寫電話號碼或電子信箱'],
    ['品項限制有電子信箱', rn1({ goods_restrictions: '詳洽 someone@example.gov.tw' }), '不能寫電話號碼或電子信箱'],
    ['應備文件不是陣列（沒有要寫 []）', rn1({ required_documents: null }), `.required_documents 要是最多 ${RECRUITMENT_LIMITS.documents} 項`],
    [
      `應備文件超過 ${RECRUITMENT_LIMITS.documents} 項`,
      rn1({ required_documents: Array.from({ length: RECRUITMENT_LIMITS.documents + 1 }, (_, i) => `文件${i}`) }),
      `.required_documents 要是最多 ${RECRUITMENT_LIMITS.documents} 項`,
    ],
    ['應備文件一項超過上限', rn1({ required_documents: ['字'.repeat(RECRUITMENT_LIMITS.document + 1)] }), `required_documents[0] 要 1–${RECRUITMENT_LIMITS.document} 個字`],
    ['應備文件有一項是空的', rn1({ required_documents: ['申請書', ''] }), 'required_documents[1] 要 1–'],
    ['應備文件有一項有換行', rn1({ required_documents: ['申請書\n切結書'] }), '控制字元'],
    ['應備文件重複', rn1({ required_documents: ['申請書', '申請書'] }), 'required_documents[1]「申請書」重複了'],
    ['應備文件有電話', rn1({ required_documents: ['洽 02-2960-3456 索取申請書'] }), 'required_documents[0] 不能寫電話號碼或電子信箱'],
  ])('%s：不產生', (_name, notices, expected) => {
    const problems = problemsOf(buildBundle(spec({ recruitments: notices as BundleRecruitmentNotice[] }), []));
    expect(problems.join('\n')).toContain(expected);
  });

  it('換掉舊公告的（replaces）：沒有的場地不寫這個鍵；有的放在最後；摘要寫幾個換掉舊的；網址可以和這組公告相同', () => {
    const url = rn().source.url;
    const shuffled = { replaces: 'https://www.example.org/recruit/0', recruitment: rec(), name: '乙市場', district_code: '65000150' };
    const result = buildBundle(
      spec({ publish: false, recruitments: [rn({ venues: [rv(), shuffled as unknown as BundleRecruitmentVenue, rv({ name: '丙市場', replaces: url })] })] }),
      [],
    );
    const b = okBundle(result);
    const venues = b.recruitments![0]!.venues;
    expect(venues.map((v) => Object.keys(v))).toEqual([
      ['name', 'district_code', 'recruitment'],
      ['name', 'district_code', 'recruitment', 'replaces'],
      ['name', 'district_code', 'recruitment', 'replaces'],
    ]);
    expect(venues.map((v) => v.replaces)).toEqual([undefined, 'https://www.example.org/recruit/0', url]);
    if (!result.ok) throw new Error('unreachable');
    expect(result.lines).toEqual(['招商：1 份公告、3 個場地（其中 2 個換掉舊的）']);
    expect(checkBundle(b, '20261209-test-bundle')).toEqual([]);
  });

  it('攤位都租出去了：把常態招商換成已額滿（沒有期限、聯絡說明寫資料日期）', () => {
    const full = rec({
      status: 'full',
      apply_start: null,
      apply_end: null,
      apply_method: null,
      apply_url: null,
      selection: null,
      quota: null,
      goods_restrictions: null,
      required_documents: [],
      contact_note: '市場處 2027 年 1 月版的空攤明細表已經沒有這座市場',
    });
    expect(checkRecruitments([rn({ venues: [rv({ recruitment: full, replaces: 'https://www.example.org/recruit/1' })] })], TODAY)).toEqual([]);
  });

  it.each<[string, unknown]>([
    ['http', 'http://www.example.org/recruit/0'],
    ['有帳號密碼', 'https://user:pw@example.org/'],
    ['前面有空白', ' https://www.example.org/recruit/0'],
    ['空字串', ''],
    ['null（沒有要換的就不寫這個鍵）', null],
    ['招商代碼（寫入包不寫代碼，用公告網址找）', { id: 'x', version: 1 }],
  ])('要換掉的舊公告不是 https 網址（%s）：不產生', (_name, replaces) => {
    const problems = problemsOf(
      buildBundle(spec({ recruitments: [rn({ venues: [rv({ replaces } as Partial<Record<keyof BundleRecruitmentVenue, unknown>>)] })] }), []),
    );
    expect(problems.join('\n')).toContain('recruitments[0].venues[0].replaces 要是舊公告的 https:// 網址');
  });

  it('上限、「招商中要有結束日」和資料庫的 admin_put_recruitments、parse_recruitment_input 相同', () => {
    const rpc = readFileSync(join(ROOT, 'supabase/migrations/20261211000003_bundle_recruitments.sql'), 'utf8');
    expect(rpc).toContain(`if v_n < 1 or v_n > ${BUNDLE_LIMITS.recruitmentVenues} then`);
    expect(rpc).toContain("「招商中」要寫報名結束日或截止時間");
    const parse = readFileSync(join(ROOT, 'supabase/migrations/20261203000005_admin_recruitments.sql'), 'utf8');
    expect(parse).toContain(`品項限制最多 ${RECRUITMENT_LIMITS.text} 字`);
    expect(parse).toContain(`jsonb_array_length(p -> 'required_documents') > ${RECRUITMENT_LIMITS.documents}`);
    expect(parse).toContain(`char_length(v_doc) > ${RECRUITMENT_LIMITS.document}`);
    expect(parse).toContain(`not between ${RECRUITMENT_LIMITS.quotaMin} and ${RECRUITMENT_LIMITS.quotaMax}`);
  });
});

/** 一段休市（產生日期 2026-12-09 之後的） */
function closurePeriod(over: Partial<Record<keyof BundleClosurePeriod, unknown>> = {}): BundleClosurePeriod {
  return { first_day: '2027-01-07', last_day: '2027-01-07', reason: 'other', note: null, ...over } as BundleClosurePeriod;
}

/** 休市裡的一個場地 */
function closureVenue(over: Partial<Record<keyof BundleClosureVenue, unknown>> = {}): BundleClosureVenue {
  return { name: '甲市場', district_code: '63000010', ...over } as BundleClosureVenue;
}

/** 休市的一組（同一份公告裡日期相同的幾個場地） */
function closureNotice(over: Partial<Record<keyof BundleClosureNotice, unknown>> = {}): BundleClosureNotice {
  return {
    source: {
      kind: 'official_site',
      title: '116年公有市場休市日',
      publisher: '臺北市市場處',
      url: 'https://www.example.org/closed/1',
    },
    periods: [closurePeriod()],
    venues: [closureVenue()],
    ...over,
  } as BundleClosureNotice;
}

/** 只有一段、換掉一部分欄位的一組 */
const closure1 = (over: Partial<Record<keyof BundleClosurePeriod, unknown>>): BundleClosureNotice[] => [
  closureNotice({ periods: [closurePeriod(over)] }),
];

describe('休市（closures）：市場處公布的整年休市日，寫進場地頁的「近期休市」', () => {
  it('只有休市的寫入包：沒有檔案也可以，欄位整理成固定順序；摘要寫幾組、幾個場地、合計幾段', () => {
    const shuffled = {
      venues: [{ district_code: '63000020', name: '乙市場' }],
      periods: [{ note: '先問自治會', reason: 'lunar_new_year', last_day: '2027-02-10', first_day: '2027-02-06' }],
      source: { url: 'https://www.example.org/closed/2', publisher: null, title: '春節營業時間', kind: 'organizer_notice' },
    };
    const result = buildBundle(
      spec({
        publish: false,
        closures: [
          closureNotice({
            periods: [closurePeriod(), closurePeriod({ first_day: '2027-01-21', last_day: '2027-01-21' })],
            venues: [closureVenue(), closureVenue({ name: '丙市場' })],
          }),
          shuffled as unknown as BundleClosureNotice,
        ],
      }),
      [],
    );
    const b = okBundle(result);
    expect(b.files).toEqual([]);
    const g = b.closures![1]!;
    expect(Object.keys(g)).toEqual(['source', 'periods', 'venues']);
    expect(Object.keys(g.source)).toEqual(['kind', 'title', 'publisher', 'url']);
    expect(Object.keys(g.periods[0]!)).toEqual(['first_day', 'last_day', 'reason', 'note']);
    expect(Object.keys(g.venues[0]!)).toEqual(['name', 'district_code']);
    expect(g.periods).toEqual([{ first_day: '2027-02-06', last_day: '2027-02-10', reason: 'lunar_new_year', note: '先問自治會' }]);
    if (!result.ok) throw new Error('unreachable');
    // 第 1 組 2 段 × 2 個場地＋第 2 組 1 段 × 1 個場地
    expect(result.lines).toEqual(['休市：2 組、3 個場地、合計 5 段']);
    expect(checkBundle(b, '20261209-test-bundle')).toEqual([]);
  });

  it('原因＝資料庫的 enum（寫入包用 App 的對照表檢查）', () => {
    const mig = readFileSync(join(ROOT, 'supabase/migrations/20261130000005_venues.sql'), 'utf8');
    const m = /create type public\.closure_reason as enum \(([^)]+)\);/.exec(mig);
    expect(m).not.toBeNull();
    expect([...m![1]!.matchAll(/'([a-z_]+)'/g)].map((x) => x[1]!).sort()).toEqual(Object.keys(CLOSURE_REASONS).sort());
  });

  it('可以：產生日期當天才結束、隔年最後一天、剛好 366 天、相鄰的兩段、說明剛好上限、說明裡的日期與月份', () => {
    const ok = (periods: BundleClosurePeriod[]) => expect(checkClosures([closureNotice({ periods })], TODAY)).toEqual([]);
    ok([closurePeriod({ first_day: '2026-12-01', last_day: TODAY })]);
    // 明年的年曆年底前就會公布：明年 12 月 31 日超過 365 天也可以
    ok([closurePeriod({ first_day: '2027-12-31', last_day: '2027-12-31' })]);
    ok([closurePeriod({ first_day: '2026-12-31', last_day: '2027-12-31' })]);
    ok([closurePeriod({ first_day: '2027-02-14', last_day: '2027-02-15' }), closurePeriod({ first_day: '2027-02-16', last_day: '2027-02-16' })]);
    ok([closurePeriod({ note: '字'.repeat(BUNDLE_LIMITS.closureNote) })]);
    ok([closurePeriod({ note: '臺北市市場處公布的 2027 年公有市場休市日；部分市場略有不同，請先問市場自治會。' })]);
    for (const reason of Object.keys(CLOSURE_REASONS)) ok([closurePeriod({ reason })]);
    const venues = Array.from({ length: BUNDLE_LIMITS.closureVenues }, (_, i) => closureVenue({ name: `場地${i}` }));
    expect(checkClosures([closureNotice({ venues })], TODAY)).toEqual([]);
  });

  it('同一份公告各市場休的日子不一樣：分成好幾組，網址可以相同；同一個場地在不同組、日期沒有重疊也可以', () => {
    const second = closureNotice({
      periods: [closurePeriod({ first_day: '2027-02-06', last_day: '2027-02-10', reason: 'lunar_new_year' })],
      venues: [closureVenue(), closureVenue({ district_code: '63000020' })],
    });
    expect(checkClosures([closureNotice(), second], TODAY)).toEqual([]);
  });

  const periodsOf = (n: number): BundleClosurePeriod[] =>
    Array.from({ length: n }, (_, i) => {
      // 每五天一段：都在產生日期之後、隔年年底之前，也不重疊
      const day = new Date(Date.UTC(2026, 11, 20 + i * 5)).toISOString().slice(0, 10);
      return closurePeriod({ first_day: day, last_day: day });
    });

  it.each<[string, unknown, string]>([
    ['不是陣列', closureNotice(), `closures 要是 1–${BUNDLE_LIMITS.closures} 組休市`],
    [
      `超過 ${BUNDLE_LIMITS.closures} 組`,
      Array.from({ length: BUNDLE_LIMITS.closures + 1 }, (_, i) => closureNotice({ venues: [closureVenue({ name: `場地${i}` })] })),
      `closures 要是 1–${BUNDLE_LIMITS.closures} 組休市`,
    ],
    ['一組多一個欄位', [{ ...closureNotice(), year: 2027 }], '的欄位要剛好是 source、periods、venues'],
    [
      '來源類型是新聞（直接寫入不收）',
      [closureNotice({ source: { kind: 'news', title: 'x', publisher: '測試日報', url: 'https://a.org' } })],
      '直接寫入只收',
    ],
    ['公告沒附網址', [closureNotice({ source: { kind: 'organizer_notice', title: 'x', publisher: null, url: null } })], '一定要附網址'],
    ['來源名稱前後有空白', [closureNotice({ source: { kind: 'official_site', title: ' x', publisher: null, url: 'https://a.org' } })], '整理好的樣子'],
    ['沒有任何一段', [closureNotice({ periods: [] })], `periods 要是 1–${BUNDLE_LIMITS.closurePeriods} 段休市`],
    [
      `超過 ${BUNDLE_LIMITS.closurePeriods} 段`,
      [closureNotice({ periods: periodsOf(BUNDLE_LIMITS.closurePeriods + 1) })],
      `periods 要是 1–${BUNDLE_LIMITS.closurePeriods} 段休市`,
    ],
    ['一段少一個欄位（沒有說明要寫 null）', [closureNotice({ periods: [{ first_day: '2027-01-07', last_day: '2027-01-07', reason: 'other' }] })], '（沒有說明寫 null）'],
    ['日期格式不對', closure1({ first_day: '2027/01/07' }), '都要是真的日期 YYYY-MM-DD'],
    ['沒有這一天', closure1({ first_day: '2027-02-29', last_day: '2027-02-29' }), '都要是真的日期 YYYY-MM-DD'],
    ['恢復日期未定（寫入包一定要有最後一天）', closure1({ last_day: null }), '都要是真的日期 YYYY-MM-DD'],
    ['最後一天早於第一天', closure1({ last_day: '2027-01-06' }), 'last_day「2027-01-06」不能早於 first_day「2027-01-07」'],
    ['超過 366 天', closure1({ first_day: '2026-12-30', last_day: '2027-12-31' }), `超過 ${BUNDLE_LIMITS.closureDays} 天`],
    ['產生日期之前就結束了（拿到去年的公告）', closure1({ first_day: '2026-12-01', last_day: '2026-12-08' }), '在產生日期 2026-12-09 之前就結束了'],
    ['年份打成後年', closure1({ first_day: '2028-01-07', last_day: '2028-01-07' }), '在產生日期的隔年以後'],
    [
      '同一組兩段重疊（同一天寫了兩次）',
      [closureNotice({ periods: [closurePeriod({ last_day: '2027-01-10' }), closurePeriod({ first_day: '2027-01-10', last_day: '2027-01-11' })] })],
      'closures[0].periods[1]（2027-01-10～2027-01-11）和 closures[0].periods[0]（2027-01-07～2027-01-10）重疊',
    ],
    ['原因是中文', closure1({ reason: '春節休市' }), '.reason 要是 lunar_new_year、typhoon、renovation、festival、other 其中一個'],
    ['沒寫原因', closure1({ reason: null }), '.reason 要是'],
    ['說明是空字串（沒有要寫 null）', closure1({ note: '' }), `.note 要 1–${BUNDLE_LIMITS.closureNote} 個字`],
    ['說明超過上限', closure1({ note: '字'.repeat(BUNDLE_LIMITS.closureNote + 1) }), `.note 要 1–${BUNDLE_LIMITS.closureNote} 個字`],
    ['說明有換行', closure1({ note: '部分市場\n略有不同' }), '控制字元'],
    ['說明有電話', closure1({ note: '請先電話詢問 02-2550-5220' }), '.note 不能寫電話號碼或電子信箱'],
    ['沒有場地', [closureNotice({ venues: [] })], `venues 要是 1–${BUNDLE_LIMITS.closureVenues} 個場地`],
    [
      `場地超過 ${BUNDLE_LIMITS.closureVenues} 個`,
      [closureNotice({ venues: Array.from({ length: BUNDLE_LIMITS.closureVenues + 1 }, (_, i) => closureVenue({ name: `場地${i}` })) })],
      `venues 要是 1–${BUNDLE_LIMITS.closureVenues} 個場地`,
    ],
    ['場地多一個欄位（休市是整個場地的事，不分樓層）', [closureNotice({ venues: [{ ...closureVenue(), floor: '1樓' }] })], 'venues[0] 的欄位要剛好是 name、district_code'],
    ['場地名稱前後有空白', [closureNotice({ venues: [closureVenue({ name: '甲市場 ' })] })], '前後不能有空白'],
    ['行政區代碼不是 8 碼', [closureNotice({ venues: [closureVenue({ district_code: '63000' })] })], 'district_code 要是 8 碼'],
    [
      '同一組裡同一個場地兩次（臺／台算同一個）',
      [closureNotice({ venues: [closureVenue({ name: '臺北市場' }), closureVenue({ name: '台北市場' })] })],
      '同一組裡一個場地只寫一次',
    ],
    [
      '同一個場地在兩組的日期重疊（伺服器會略過後寫的，看起來像寫了）',
      [
        closureNotice(),
        closureNotice({
          periods: [closurePeriod({ first_day: '2027-03-01', last_day: '2027-03-01' }), closurePeriod({ first_day: '2027-01-05', last_day: '2027-01-08' })],
          venues: [closureVenue({ name: '乙市場' }), closureVenue()],
        }),
      ],
      'closures[1].venues[1]「甲市場」在 closures[0].periods[0] 已經寫了 2027-01-07～2027-01-07，和 closures[1].periods[1] 重疊',
    ],
  ])('%s：不產生', (_name, notices, expected) => {
    const problems = problemsOf(buildBundle(spec({ closures: notices as BundleClosureNotice[] }), []));
    expect(problems.join('\n')).toContain(expected);
  });

  it('上限、「最晚寫到明年年底」和資料庫的 admin_put_closures 相同', () => {
    const rpc = readFileSync(join(ROOT, 'supabase/migrations/20261226000005_bundle_closures.sql'), 'utf8');
    expect(rpc).toContain(`if v_nv < 1 or v_nv > ${BUNDLE_LIMITS.closureVenues} or`);
    expect(rpc).toContain(`if v_np < 1 or v_np > ${BUNDLE_LIMITS.closurePeriods} then`);
    expect(rpc).toContain(`if v_last - v_first + 1 > ${BUNDLE_LIMITS.closureDays} then`);
    expect(rpc).toContain(`char_length(v_note) > ${BUNDLE_LIMITS.closureNote} then`);
    expect(rpc).toContain("make_date(pg_catalog.date_part('year', public.taipei_today())::int + 1, 12, 31)");
  });
});

describe('checkBundle：寫入包的結構', () => {
  const good = (): WriteBundle =>
    okBundle(
      buildBundle(spec({ replaceDrafts: ['甲夜市'] }), [
        venueFile([venueLine({ name: '甲夜市' })]),
        venueFile([venueLine({ name: '丁市場' })], `${RETAIL_MARKET.title}.csv`),
        sessionFile('甲夜市'),
      ]),
    );

  it('剛產生的寫入包沒有問題', () => {
    expect(checkBundle(good(), '20261209-test-bundle')).toEqual([]);
  });

  it('檔名要等於代碼', () => {
    expect(checkBundle(good(), '20261209-other')).toEqual(['id「20261209-test-bundle」要和檔名「20261209-other」相同']);
  });

  it.each<[string, (b: Record<string, unknown>) => void, string]>([
    ['多一個欄位', (b) => (b.extra = 1), '最上層的欄位'],
    ['format 不是 1', (b) => (b.format = 2), 'format 要是 1'],
    ['label 空白', (b) => (b.label = ' '), 'label 要是'],
    ['made_on 不是日期', (b) => (b.made_on = '12/09'), 'made_on'],
    ['publish 不是布林', (b) => (b.publish = 'true'), 'publish'],
    ['replace_drafts 有前後空白', (b) => (b.replace_drafts = [' 甲夜市']), 'replace_drafts 每一項'],
    ['replace_drafts 不在場地裡', (b) => (b.replace_drafts = ['乙夜市']), '「乙夜市」不在這包的場地裡'],
    ['沒有檔案', (b) => (b.files = []), 'files 要是'],
    ['locations 是空的', (b) => (b.locations = []), 'locations 要是'],
    ['locations 有問題', (b) => (b.locations = [loc({ district_code: 'x' })]), 'district_code 要是 8 碼'],
    ['legal_bases 是空的', (b) => (b.legal_bases = []), 'legal_bases 要是'],
    ['legal_bases 有問題', (b) => (b.legal_bases = [lb({ to: 'unknown' })]), 'from、to 只能是'],
    ['venue_kinds 是空的', (b) => (b.venue_kinds = []), 'venue_kinds 要是'],
    ['venue_kinds 有問題', (b) => (b.venue_kinds = [vk({ to: 'unknown' })]), 'from、to 要是場地類型的代碼'],
    ['districts 是空的', (b) => (b.districts = []), 'districts 要是'],
    ['districts 有問題', (b) => (b.districts = [dc({ to: '66000010' })]), '沒有要改的'],
    ['stall_lists 是空的', (b) => (b.stall_lists = []), 'stall_lists 要是'],
    ['stall_lists 有問題', (b) => (b.stall_lists = [sl({ kind: 'x' })]), 'kind 要是 items'],
    ['stall_lists 的資料日期比產生日期晚', (b) => (b.stall_lists = [sl({ as_of: '2026-12-10' })]), '比產生日期 2026-12-09 晚'],
  ])('%s', (_name, mutate, expected) => {
    const b = good() as unknown as Record<string, unknown>;
    mutate(b);
    expect(checkBundle(b, '20261209-test-bundle').join('\n')).toContain(expected);
  });

  it.each<[string, (f: Record<string, unknown>) => void, string]>([
    ['資料類型不對', (f) => (f.entity_type = 'photos'), 'entity_type 不對'],
    ['檔名太長', (f) => (f.file_name = '字'.repeat(BUNDLE_LIMITS.fileName + 1)), 'file_name'],
    ['來源不是 https', (f) => (f.source = { ...(f.source as object), url: 'http://data.gov.tw/x' }), 'source 不對'],
    ['來源類型不能是未知', (f) => (f.source = { ...(f.source as object), kind: 'unknown' }), 'source 不對'],
    ['來源類型是其他（直接寫入不收）', (f) => (f.source = { ...(f.source as object), kind: 'other' }), '直接寫入只收'],
    [
      '主辦單位公告沒附網址（App 放行、直接寫入不行）',
      (f) => (f.source = { ...(f.source as object), kind: 'organizer_notice', url: null }),
      '一定要附網址',
    ],
    ['來源少欄位', (f) => (f.source = { kind: 'gov_open_data', title: 'x', publisher: 'y' }), 'source 的欄位'],
    ['沒有列', (f) => (f.rows = []), 'rows 要是'],
    ['列號重複', (f) => (f.rows = [...(f.rows as unknown[]), ...(f.rows as unknown[])]), 'row_no 要是不重複的正整數'],
    ['列有不認得的鍵', (f) => (f.rows = [{ ...(f.rows as Record<string, unknown>[])[0], action: 'update' }]), '只能有'],
  ])('檔案：%s', (_name, mutate, expected) => {
    const b = good() as unknown as { files: Record<string, unknown>[] };
    mutate(b.files[0]!);
    expect(checkBundle(b, '20261209-test-bundle').join('\n')).toContain(expected);
  });

  it('不是物件', () => {
    expect(checkBundle([], 'x')).toEqual(['不是 JSON 物件']);
    expect(checkBundle(null, 'x')).toEqual(['不是 JSON 物件']);
  });

  it('只有位置確認的寫入包：files 可以是空的；沒有 locations 時不行', () => {
    const b = okBundle(buildBundle(spec({ locations: [loc()] }), [])) as unknown as Record<string, unknown>;
    expect(checkBundle(b, '20261209-test-bundle')).toEqual([]);
    delete b.locations;
    expect(checkBundle(b, '20261209-test-bundle').join('\n')).toContain('files 要是');
  });

  it('只有分類調整的寫入包：files 可以是空的；沒有 legal_bases 時不行', () => {
    const b = okBundle(buildBundle(spec({ legalBases: [lb()] }), [])) as unknown as Record<string, unknown>;
    expect(checkBundle(b, '20261209-test-bundle')).toEqual([]);
    delete b.legal_bases;
    expect(checkBundle(b, '20261209-test-bundle').join('\n')).toContain('files 要是');
  });

  it('只有類型調整的寫入包：files 可以是空的；沒有 venue_kinds 時不行', () => {
    const b = okBundle(buildBundle(spec({ venueKinds: [vk()] }), [])) as unknown as Record<string, unknown>;
    expect(checkBundle(b, '20261209-test-bundle')).toEqual([]);
    delete b.venue_kinds;
    expect(checkBundle(b, '20261209-test-bundle').join('\n')).toContain('files 要是');
  });

  it('只有行政區指定的寫入包：files 可以是空的；沒有 districts 時不行', () => {
    const b = okBundle(buildBundle(spec({ districts: [dc()] }), [])) as unknown as Record<string, unknown>;
    expect(checkBundle(b, '20261209-test-bundle')).toEqual([]);
    delete b.districts;
    expect(checkBundle(b, '20261209-test-bundle').join('\n')).toContain('files 要是');
  });

  it('只有營業時段刪除或別名補充的寫入包：files 可以是空的；兩段都沒有時不行', () => {
    const r = okBundle(buildBundle(spec({ sessionRemovals: [sr()] }), [])) as unknown as Record<string, unknown>;
    expect(checkBundle(r, '20261209-test-bundle')).toEqual([]);
    const a = okBundle(buildBundle(spec({ aliases: [al()] }), [])) as unknown as Record<string, unknown>;
    expect(checkBundle(a, '20261209-test-bundle')).toEqual([]);
    delete r.session_removals;
    expect(checkBundle(r, '20261209-test-bundle').join('\n')).toContain('files 要是');
    delete a.aliases;
    expect(checkBundle(a, '20261209-test-bundle').join('\n')).toContain('files 要是');
  });

  it('只有簡介更新的寫入包：files 可以是空的；沒有 descriptions 時不行', () => {
    const b = okBundle(buildBundle(spec({ descriptions: [ds()] }), [])) as unknown as Record<string, unknown>;
    expect(checkBundle(b, '20261209-test-bundle')).toEqual([]);
    delete b.descriptions;
    expect(checkBundle(b, '20261209-test-bundle').join('\n')).toContain('files 要是');
  });

  it('簡介更新的內容在 checkBundle 也會檢查（repo 裡手改的寫入包擋得住）', () => {
    const b = okBundle(buildBundle(spec({ descriptions: [ds()] }), [])) as unknown as { descriptions: Record<string, unknown>[] };
    b.descriptions[0]!.to = '2026 年改建，請打 06-279-6881。';
    expect(checkBundle(b, '20261209-test-bundle').join('\n')).toContain('descriptions[0].to 不能寫電話號碼或電子信箱');
    (b as unknown as { descriptions: unknown }).descriptions = [];
    expect(checkBundle(b, '20261209-test-bundle').join('\n')).toContain('descriptions 要是 1–');
  });

  it('只有攤位清單的寫入包：files 可以是空的；沒有 stall_lists 時不行', () => {
    const b = okBundle(buildBundle(spec({ stallLists: [sl()] }), [])) as unknown as Record<string, unknown>;
    expect(checkBundle(b, '20261209-test-bundle')).toEqual([]);
    delete b.stall_lists;
    expect(checkBundle(b, '20261209-test-bundle').join('\n')).toContain('files 要是');
  });

  it('攤位清單的內容在 checkBundle 也會檢查（repo 裡手改的寫入包擋得住）', () => {
    const b = okBundle(buildBundle(spec({ stallLists: [sl()] }), [])) as unknown as { stall_lists: BundleStallList[] };
    b.stall_lists[0]!.venues[0]!.items = [['地瓜球', 2], ['地瓜 球', 1]];
    expect(checkBundle(b, '20261209-test-bundle').join('\n')).toContain('要合併成一項');
  });

  it('只有招商的寫入包：files 可以是空的；沒有 recruitments 時不行', () => {
    const b = okBundle(buildBundle(spec({ recruitments: [rn()] }), [])) as unknown as Record<string, unknown>;
    expect(checkBundle(b, '20261209-test-bundle')).toEqual([]);
    delete b.recruitments;
    expect(checkBundle(b, '20261209-test-bundle').join('\n')).toContain('files 要是');
  });

  it('只有休市的寫入包：files 可以是空的；沒有 closures 時不行', () => {
    const b = okBundle(buildBundle(spec({ closures: [closureNotice()] }), [])) as unknown as Record<string, unknown>;
    expect(checkBundle(b, '20261209-test-bundle')).toEqual([]);
    delete b.closures;
    expect(checkBundle(b, '20261209-test-bundle').join('\n')).toContain('files 要是');
  });

  it('休市的內容在 checkBundle 也會檢查；日期和寫入包自己的產生日期比（不是今天：過了的寫入包照樣通過）', () => {
    const b = okBundle(buildBundle(spec({ closures: [closureNotice()] }), [])) as unknown as {
      made_on: string;
      closures: BundleClosureNotice[];
    };
    b.made_on = '2027-01-08';
    expect(checkBundle(b, '20261209-test-bundle').join('\n')).toContain('在產生日期 2027-01-08 之前就結束了');
    b.made_on = '2025-12-31';
    expect(checkBundle(b, '20261209-test-bundle').join('\n')).toContain('在產生日期的隔年以後');
    b.made_on = '2026-12-09';
    expect(checkBundle(b, '20261209-test-bundle')).toEqual([]);
    (b as unknown as { closures: unknown }).closures = [];
    expect(checkBundle(b, '20261209-test-bundle').join('\n')).toContain('closures 要是 1–');
  });

  it('只有地址改正的寫入包：files 可以是空的；沒有 addresses 時不行', () => {
    const b = okBundle(buildBundle(spec({ addresses: [ad()] }), [])) as unknown as Record<string, unknown>;
    expect(checkBundle(b, '20261209-test-bundle')).toEqual([]);
    delete b.addresses;
    expect(checkBundle(b, '20261209-test-bundle').join('\n')).toContain('files 要是');
  });

  it('地址改正的內容在 checkBundle 也會檢查（repo 裡手改的寫入包擋得住）', () => {
    const b = okBundle(buildBundle(spec({ addresses: [ad()] }), [])) as unknown as { addresses: Record<string, unknown>[] };
    b.addresses[0]!.to = '台中市北屯區甲街24巷48號';
    expect(checkBundle(b, '20261209-test-bundle').join('\n')).toContain('from 和 to 一樣');
    b.addresses[0]!.to = '臺中市西屯區乙路二段189巷57號';
    b.addresses[0]!.note = 'x';
    expect(checkBundle(b, '20261209-test-bundle').join('\n')).toContain('欄位要剛好是');
  });

  it('只有歇業註記的寫入包：files 可以是空的；沒有 closed_venues 時不行', () => {
    const b = okBundle(buildBundle(spec({ closedVenues: [cl()] }), [])) as unknown as Record<string, unknown>;
    expect(checkBundle(b, '20261209-test-bundle')).toEqual([]);
    delete b.closed_venues;
    expect(checkBundle(b, '20261209-test-bundle').join('\n')).toContain('files 要是');
  });

  it('歇業註記的內容在 checkBundle 也會檢查（repo 裡手改的寫入包擋得住）', () => {
    const b = okBundle(buildBundle(spec({ closedVenues: [cl()] }), [])) as unknown as {
      closed_venues: { source: Record<string, unknown> }[];
    };
    b.closed_venues[0]!.source.url = 'http://news.example.org/closed/1';
    expect(checkBundle(b, '20261209-test-bundle').join('\n')).toContain('closed_venues[0].source.url 一定要有');
    (b.closed_venues[0] as unknown as { to: string }).to = 'permanently_closed';
    expect(checkBundle(b, '20261209-test-bundle').join('\n')).toContain('closed_venues[0].to 只能是');
    (b as unknown as { closed_venues: unknown }).closed_venues = [];
    expect(checkBundle(b, '20261209-test-bundle').join('\n')).toContain('closed_venues 要是 1–');
  });

  it('只有管理單位與電話的寫入包：files 可以是空的；沒有 contacts 時不行', () => {
    const b = okBundle(buildBundle(spec({ contacts: [ct()] }), [])) as unknown as Record<string, unknown>;
    expect(checkBundle(b, '20261209-test-bundle')).toEqual([]);
    delete b.contacts;
    expect(checkBundle(b, '20261209-test-bundle').join('\n')).toContain('files 要是');
  });

  it('管理單位與電話的內容在 checkBundle 也會檢查（repo 裡手改的寫入包擋得住）', () => {
    const b = okBundle(buildBundle(spec({ contacts: [ct()] }), [])) as unknown as { contacts: Record<string, unknown>[] };
    b.contacts[0]!.contact_phone = '0912-345-678';
    expect(checkBundle(b, '20261209-test-bundle').join('\n')).toContain('contacts[0].contact_phone 不能是手機號碼');
    (b as unknown as { contacts: unknown }).contacts = [];
    expect(checkBundle(b, '20261209-test-bundle').join('\n')).toContain('contacts 要是 1–');
  });

  it('只有攤位費方案結束的寫入包：files 可以是空的；沒有 fee_ends 時不行', () => {
    const b = okBundle(buildBundle(spec({ feeEnds: [fe()] }), [])) as unknown as Record<string, unknown>;
    expect(checkBundle(b, '20261209-test-bundle')).toEqual([]);
    delete b.fee_ends;
    expect(checkBundle(b, '20261209-test-bundle').join('\n')).toContain('files 要是');
  });

  it('攤位費方案結束的內容在 checkBundle 也會檢查（repo 裡手改的寫入包擋得住）', () => {
    const b = okBundle(buildBundle(spec({ feeEnds: [fe()] }), [])) as unknown as { fee_ends: Record<string, unknown>[] };
    b.fee_ends[0]!.goods_scope = '其他';
    expect(checkBundle(b, '20261209-test-bundle').join('\n')).toContain('fee_ends[0].goods_scope 要是品項範圍的代碼');
    (b as unknown as { fee_ends: unknown }).fee_ends = [];
    expect(checkBundle(b, '20261209-test-bundle').join('\n')).toContain('fee_ends 要是 1–');
  });

  it('招商的內容在 checkBundle 也會檢查；招商中的期限和寫入包自己的產生日期比（不是今天）', () => {
    const b = okBundle(buildBundle(spec({ recruitments: [rn()] }), [])) as unknown as {
      made_on: string;
      recruitments: BundleRecruitmentNotice[];
    };
    const r = b.recruitments[0]!.venues[0]!.recruitment;
    r.contact_note = '請洽 02-2276-5006';
    expect(checkBundle(b, '20261209-test-bundle').join('\n')).toContain('不能寫電話號碼或電子信箱');
    r.contact_note = null;
    expect(checkBundle(b, '20261209-test-bundle')).toEqual([]);
    b.made_on = '2026-12-22';
    expect(checkBundle(b, '20261209-test-bundle').join('\n')).toContain('已經截止了');
  });

  it('營業時段刪除、別名補充的內容在 checkBundle 也會檢查（repo 裡手改的寫入包擋得住）', () => {
    const b = okBundle(buildBundle(spec({ sessionRemovals: [sr()], aliases: [al()] }), [])) as unknown as {
      session_removals: Record<string, unknown>[];
      aliases: Record<string, unknown>[];
    };
    b.session_removals[0]!.opens_at = '6:00';
    b.aliases[0]!.add = ['甲夜市、乙夜市'];
    const problems = checkBundle(b, '20261209-test-bundle').join('\n');
    expect(problems).toContain("opens_at、closes_at 要是 'HH:MM' 或 null");
    expect(problems).toContain('不能有逗號、頓號、分號');
  });
});

describe('formatBundle：固定格式', () => {
  it('JSON.parse 回來一模一樣；每一列一行', () => {
    const b = okBundle(buildBundle(spec(), [venueFile([venueLine({ name: '甲夜市' }), venueLine({ name: '乙夜市' })])]));
    const text = formatBundle(b);
    expect(JSON.parse(text)).toEqual(b);
    expect(text.endsWith('}\n')).toBe(true);
    const rowLines = text.split('\n').filter((l) => l.startsWith('        {"row_no"'));
    expect(rowLines).toHaveLength(2);
  });

  it('位置確認：接在 files 後面、一個場地一行；沒有檔案時寫成 "files": []', () => {
    const only = okBundle(buildBundle(spec({ locations: [loc(), loc({ name: '乙夜市' })] }), []));
    const text = formatBundle(only);
    expect(JSON.parse(text)).toEqual(only);
    expect(text).toContain('  "files": [],\n  "locations": [\n    {"name":"甲夜市",');
    expect(text.split('\n').filter((l) => l.startsWith('    {"name"'))).toHaveLength(2);

    const both = okBundle(buildBundle(spec({ locations: [loc({ name: '乙夜市' })] }), [venueFile([venueLine({ name: '甲夜市' })])]));
    expect(JSON.parse(formatBundle(both))).toEqual(both);
  });

  it('沒有位置確認：輸出和加入位置確認之前一模一樣（已經寫入的寫入包檔案不會變）', () => {
    const b = okBundle(buildBundle(spec(), [venueFile([venueLine({ name: '甲夜市' })])]));
    const text = formatBundle(b);
    expect(text).not.toContain('locations');
    expect(text).not.toContain('legal_bases');
    expect(text).toMatch(/\n {6}\]\n {4}\}\n {2}\]\n\}\n$/);
  });

  it('分類調整：接在位置確認後面、一個場地一行；只有分類調整時寫成 "files": []', () => {
    const only = okBundle(buildBundle(spec({ legalBases: [lb(), lb({ name: '乙市場' })] }), []));
    const text = formatBundle(only);
    expect(JSON.parse(text)).toEqual(only);
    expect(text).toContain('  "files": [],\n  "legal_bases": [\n    {"name":"甲市場",');
    expect(text.split('\n').filter((l) => l.startsWith('    {"name"'))).toHaveLength(2);
    expect(text.endsWith('  ]\n}\n')).toBe(true);

    const all = okBundle(
      buildBundle(spec({ locations: [loc({ name: '乙夜市' })], legalBases: [lb()] }), [
        venueFile([venueLine({ name: '甲夜市' })]),
      ]),
    );
    const allText = formatBundle(all);
    expect(JSON.parse(allText)).toEqual(all);
    // files → locations → legal_bases，前兩段的結尾有逗號
    expect(allText).toContain('    }\n  ],\n  "locations": [\n');
    expect(allText).toContain('\n  ],\n  "legal_bases": [\n');
  });

  it('類型調整：接在分類調整後面、一個場地一行；只有類型調整時寫成 "files": []；沒有就不出現', () => {
    const only = okBundle(buildBundle(spec({ venueKinds: [vk(), vk({ name: '乙市場' })] }), []));
    const text = formatBundle(only);
    expect(JSON.parse(text)).toEqual(only);
    expect(text).toContain('  "files": [],\n  "venue_kinds": [\n    {"name":"甲市場",');
    expect(text.split('\n').filter((l) => l.startsWith('    {"name"'))).toHaveLength(2);
    expect(text.endsWith('  ]\n}\n')).toBe(true);

    const all = okBundle(
      buildBundle(spec({ locations: [loc({ name: '乙夜市' })], legalBases: [lb()], venueKinds: [vk()] }), [
        venueFile([venueLine({ name: '甲夜市' })]),
      ]),
    );
    const allText = formatBundle(all);
    expect(JSON.parse(allText)).toEqual(all);
    // files → locations → legal_bases → venue_kinds
    expect(allText.indexOf('"legal_bases"')).toBeLessThan(allText.indexOf('"venue_kinds"'));
    expect(allText).toContain('\n  ],\n  "venue_kinds": [\n');
    expect(formatBundle(okBundle(buildBundle(spec({ legalBases: [lb()] }), [])))).not.toContain('venue_kinds');
  });

  it('行政區指定：接在類型調整後面（最後一段）、一個場地一行；只有行政區指定時寫成 "files": []；沒有就不出現', () => {
    const only = okBundle(buildBundle(spec({ districts: [dc(), dc({ name: '乙市場' })] }), []));
    const text = formatBundle(only);
    expect(JSON.parse(text)).toEqual(only);
    expect(text).toContain('  "files": [],\n  "districts": [\n    {"name":"甲市場","from":"66000010","to":"66000020",');
    expect(text.split('\n').filter((l) => l.startsWith('    {"name"'))).toHaveLength(2);
    expect(text.endsWith('  ]\n}\n')).toBe(true);

    const all = okBundle(
      buildBundle(
        spec({ locations: [loc({ name: '乙夜市' })], legalBases: [lb()], venueKinds: [vk()], districts: [dc()] }),
        [venueFile([venueLine({ name: '甲夜市' })])],
      ),
    );
    const allText = formatBundle(all);
    expect(JSON.parse(allText)).toEqual(all);
    // files → locations → legal_bases → venue_kinds → districts
    expect(allText.indexOf('"venue_kinds"')).toBeLessThan(allText.indexOf('"districts"'));
    expect(allText).toContain('\n  ],\n  "districts": [\n');
    expect(formatBundle(okBundle(buildBundle(spec({ venueKinds: [vk()] }), [])))).not.toContain('districts');
  });

  it('營業時段刪除、別名補充：接在行政區指定後面、一項一行；只有這兩段時寫成 "files": []；沒有就不出現', () => {
    const only = okBundle(buildBundle(spec({ sessionRemovals: [sr(), sr({ name: '乙市場' })], aliases: [al()] }), []));
    const text = formatBundle(only);
    expect(JSON.parse(text)).toEqual(only);
    expect(text).toContain('  "files": [],\n  "session_removals": [\n    {"name":"甲市場","district_code":"66000230",');
    expect(text).toContain('\n  ],\n  "aliases": [\n    {"name":"甲夜市","district_code":"63000110","add":["甲觀光夜市"],');
    expect(text.split('\n').filter((l) => l.startsWith('    {"name"'))).toHaveLength(3);
    expect(text.endsWith('  ]\n}\n')).toBe(true);

    const all = okBundle(
      buildBundle(spec({ districts: [dc()], sessionRemovals: [sr()], aliases: [al()] }), [sessionFile('甲夜市')]),
    );
    const allText = formatBundle(all);
    expect(JSON.parse(allText)).toEqual(all);
    // files → … → districts → session_removals → aliases（檔案裡的順序；寫入的順序見 apply-bundles.sql）
    expect(allText.indexOf('"districts"')).toBeLessThan(allText.indexOf('"session_removals"'));
    expect(allText.indexOf('"session_removals"')).toBeLessThan(allText.indexOf('"aliases"'));
    const plain = formatBundle(okBundle(buildBundle(spec({ districts: [dc()] }), [])));
    expect(plain).not.toContain('session_removals');
    expect(plain).not.toContain('aliases');
  });

  it('簡介更新：接在別名補充後面、攤位清單前面；一個場地一行；只有簡介更新時寫成 "files": []；沒有就不出現', () => {
    const only = okBundle(buildBundle(spec({ descriptions: [ds({ to: '2026 年改建。' }), ds({ name: '乙市場' })] }), []));
    const text = formatBundle(only);
    expect(JSON.parse(text)).toEqual(only);
    expect(text).toContain(
      '  "files": [],\n  "descriptions": [\n    {"name":"甲市場","district_code":"67000270","from":null,"to":"2026 年改建。","url":"https://www.example.org/news/1","basis":',
    );
    expect(text.split('\n').filter((l) => l.startsWith('    {"name"'))).toHaveLength(2);
    expect(text.endsWith('"}\n  ]\n}\n')).toBe(true);

    const all = okBundle(buildBundle(spec({ aliases: [al()], descriptions: [ds()], stallLists: [sl()] }), []));
    const allText = formatBundle(all);
    expect(JSON.parse(allText)).toEqual(all);
    expect(allText.indexOf('"aliases"')).toBeLessThan(allText.indexOf('"descriptions"'));
    expect(allText.indexOf('"descriptions"')).toBeLessThan(allText.indexOf('"stall_lists"'));
    expect(allText).toContain('\n  ],\n  "descriptions": [\n');
    expect(formatBundle(okBundle(buildBundle(spec({ aliases: [al()] }), [])))).not.toContain('descriptions');
  });

  it('攤位清單：接在別名補充後面（最後一段）；一組一個物件、一個場地一行；只有攤位清單時寫成 "files": []；沒有就不出現', () => {
    const only = okBundle(buildBundle(spec({ stallLists: [sl({ venues: [slv(), slv({ name: '乙夜市' })] })] }), []));
    const text = formatBundle(only);
    expect(JSON.parse(text)).toEqual(only);
    expect(text).toContain(
      '  "files": [],\n  "stall_lists": [\n    {\n      "source": {"kind":"gov_open_data","title":"測試夜市攤位營業項目",',
    );
    expect(text).toContain('\n      "kind": "items",\n      "is_complete": true,\n      "as_of": "2026-06-30",\n      "venues": [\n');
    expect(text).toContain(
      '\n        {"name":"甲夜市","district_code":"67000010","total_stalls":3,"vacant_stalls":null,"items":[["地瓜球",2],["雞排",1]]},\n',
    );
    expect(text.split('\n').filter((l) => l.startsWith('        {"name"'))).toHaveLength(2);
    expect(text.endsWith('      ]\n    }\n  ]\n}\n')).toBe(true);

    const all = okBundle(buildBundle(spec({ aliases: [al()], stallLists: [sl(), sl({ source: { ...sl().source, url: 'https://data.gov.tw/dataset/2' } })] }), [sessionFile('甲夜市')]));
    const allText = formatBundle(all);
    expect(JSON.parse(allText)).toEqual(all);
    // files → … → aliases → stall_lists；兩組之間用逗號分開
    expect(allText.indexOf('"aliases"')).toBeLessThan(allText.indexOf('"stall_lists"'));
    expect(allText).toContain('\n  ],\n  "stall_lists": [\n');
    expect(allText).toContain('\n      ]\n    },\n    {\n      "source": ');
    expect(formatBundle(okBundle(buildBundle(spec({ aliases: [al()] }), [])))).not.toContain('stall_lists');
  });

  it('招商：接在攤位清單後面（最後一段）；一組一個物件、一個場地一行；只有招商時寫成 "files": []；沒有就不出現', () => {
    const only = okBundle(buildBundle(spec({ recruitments: [rn({ venues: [rv(), rv({ name: '乙市場' })] })] }), []));
    const text = formatBundle(only);
    expect(JSON.parse(text)).toEqual(only);
    expect(text).toContain(
      '  "files": [],\n  "recruitments": [\n    {\n      "source": {"kind":"official_site","title":"115年12月市場攤位招商公告",',
    );
    expect(text).toContain(
      '\n      "venues": [\n        {"name":"甲市場","district_code":"65000020","recruitment":{"status":"open","apply_start":"2026-12-04",',
    );
    expect(text.split('\n').filter((l) => l.startsWith('        {"name"'))).toHaveLength(2);
    expect(text.endsWith('      ]\n    }\n  ]\n}\n')).toBe(true);

    const second = rn({ source: { ...rn().source, url: 'https://www.example.org/recruit/2' } });
    const all = okBundle(buildBundle(spec({ stallLists: [sl()], recruitments: [rn(), second] }), []));
    const allText = formatBundle(all);
    expect(JSON.parse(allText)).toEqual(all);
    // … → stall_lists → recruitments；兩組之間用逗號分開
    expect(allText.indexOf('"stall_lists"')).toBeLessThan(allText.indexOf('"recruitments"'));
    expect(allText).toContain('\n  ],\n  "recruitments": [\n');
    expect(allText).toContain('\n      ]\n    },\n    {\n      "source": ');
    expect(formatBundle(okBundle(buildBundle(spec({ stallLists: [sl()] }), [])))).not.toContain('recruitments');
  });

  it('休市：接在招商後面、地址改正前面；一組一個物件、一段一行、一個場地一行；只有休市時寫成 "files": []；沒有就不出現', () => {
    const two = closureNotice({
      periods: [closurePeriod(), closurePeriod({ first_day: '2027-02-06', last_day: '2027-02-10', reason: 'lunar_new_year', note: '先問自治會' })],
      venues: [closureVenue(), closureVenue({ name: '乙市場' })],
    });
    const only = okBundle(buildBundle(spec({ closures: [two] }), []));
    const text = formatBundle(only);
    expect(JSON.parse(text)).toEqual(only);
    expect(text).toContain(
      [
        '  "files": [],',
        '  "closures": [',
        '    {',
        '      "source": {"kind":"official_site","title":"116年公有市場休市日","publisher":"臺北市市場處","url":"https://www.example.org/closed/1"},',
        '      "periods": [',
        '        {"first_day":"2027-01-07","last_day":"2027-01-07","reason":"other","note":null},',
        '        {"first_day":"2027-02-06","last_day":"2027-02-10","reason":"lunar_new_year","note":"先問自治會"}',
        '      ],',
        '      "venues": [',
        '        {"name":"甲市場","district_code":"63000010"},',
        '        {"name":"乙市場","district_code":"63000010"}',
        '      ]',
        '    }',
        '  ]',
        '}',
        '',
      ].join('\n'),
    );

    const all = okBundle(buildBundle(spec({ recruitments: [rn()], closures: [two], addresses: [ad()] }), []));
    const allText = formatBundle(all);
    expect(JSON.parse(allText)).toEqual(all);
    // … → recruitments → closures → addresses
    expect(allText.indexOf('"recruitments"')).toBeLessThan(allText.indexOf('"closures"'));
    expect(allText.indexOf('"closures"')).toBeLessThan(allText.indexOf('"addresses"'));
    expect(formatBundle(okBundle(buildBundle(spec({ recruitments: [rn()] }), [])))).not.toContain('closures');
  });

  it('地址改正：接在招商後面；一個場地一行；只有地址改正時寫成 "files": []；沒有就不出現', () => {
    const only = okBundle(buildBundle(spec({ addresses: [ad(), ad({ name: '乙市場' })] }), []));
    const text = formatBundle(only);
    expect(JSON.parse(text)).toEqual(only);
    expect(text).toContain(
      '  "files": [],\n  "addresses": [\n    {"name":"甲市場","district_code":"66000060","from":"臺中市北屯區甲街24巷48號","to":"臺中市西屯區乙路二段189巷57號","basis":',
    );
    expect(text.split('\n').filter((l) => l.startsWith('    {"name"'))).toHaveLength(2);
    expect(text.endsWith('"}\n  ]\n}\n')).toBe(true);

    const all = okBundle(buildBundle(spec({ locations: [loc()], recruitments: [rn()], addresses: [ad()] }), []));
    const allText = formatBundle(all);
    expect(JSON.parse(allText)).toEqual(all);
    // locations → … → recruitments → addresses（檔案裡的順序；寫入的順序見 apply-bundles.sql：地址改正在位置確認之後）
    expect(allText.indexOf('"locations"')).toBeLessThan(allText.indexOf('"recruitments"'));
    expect(allText.indexOf('"recruitments"')).toBeLessThan(allText.indexOf('"addresses"'));
    expect(allText).toContain('\n  ],\n  "addresses": [\n');
    expect(formatBundle(okBundle(buildBundle(spec({ recruitments: [rn()] }), [])))).not.toContain('addresses');
  });

  it('歇業註記：接在地址改正後面（最後一段）；一個場地一行；只有歇業註記時寫成 "files": []；沒有就不出現', () => {
    const only = okBundle(buildBundle(spec({ closedVenues: [cl(), cl({ name: '乙夜市' })] }), []));
    const text = formatBundle(only);
    expect(JSON.parse(text)).toEqual(only);
    expect(text).toContain(
      '  "files": [],\n  "closed_venues": [\n    {"name":"甲夜市","district_code":"10013010","source":{"kind":"news","title":"甲夜市走入歷史 地主收回土地","publisher":"測試日報","url":"https://news.example.org/closed/1"},"basis":',
    );
    expect(text.split('\n').filter((l) => l.startsWith('    {"name"'))).toHaveLength(2);
    expect(text.endsWith('"}\n  ]\n}\n')).toBe(true);
    // 暫停或恢復營業：to 寫在行政區後面、來源前面
    expect(formatBundle(okBundle(buildBundle(spec({ closedVenues: [cl({ to: 'temporarily_closed' })] }), [])))).toContain(
      '    {"name":"甲夜市","district_code":"10013010","to":"temporarily_closed","source":{"kind":"news",',
    );

    const all = okBundle(buildBundle(spec({ recruitments: [rn()], addresses: [ad()], closedVenues: [cl()] }), []));
    const allText = formatBundle(all);
    expect(JSON.parse(allText)).toEqual(all);
    // … → recruitments → addresses → closed_venues（檔案裡的順序；寫入的順序見 apply-bundles.sql：招商之後、行政區指定之前）
    expect(allText.indexOf('"recruitments"')).toBeLessThan(allText.indexOf('"addresses"'));
    expect(allText.indexOf('"addresses"')).toBeLessThan(allText.indexOf('"closed_venues"'));
    expect(allText).toContain('\n  ],\n  "closed_venues": [\n');
    expect(formatBundle(okBundle(buildBundle(spec({ addresses: [ad()] }), [])))).not.toContain('closed_venues');
  });

  it('招商換掉舊公告的（replaces）：接在招商內容後面、同一行；沒有的場地不出現', () => {
    const b = okBundle(
      buildBundle(spec({ recruitments: [rn({ venues: [rv({ replaces: 'https://www.example.org/recruit/0' }), rv({ name: '乙市場' })] })] }), []),
    );
    const text = formatBundle(b);
    expect(JSON.parse(text)).toEqual(b);
    const lines = text.split('\n').filter((l) => l.startsWith('        {"name"'));
    expect(lines[0]!.endsWith('},"replaces":"https://www.example.org/recruit/0"},')).toBe(true);
    expect(lines[1]).not.toContain('replaces');
  });

  it('攤位費方案結束：接在管理單位與電話後面（最後一段）；一個方案一行；只有這一段時寫成 "files": []；沒有就不出現', () => {
    const only = okBundle(buildBundle(spec({ feeEnds: [fe(), fe({ name: '乙市場' })] }), []));
    const text = formatBundle(only);
    expect(JSON.parse(text)).toEqual(only);
    expect(text).toContain(
      '  "files": [],\n  "fee_ends": [\n    {"name":"甲市場","district_code":"63000080","plan_label":"空攤短期使用（6 個月）","goods_scope":"other","reason":',
    );
    expect(text.split('\n').filter((l) => l.startsWith('    {"name"'))).toHaveLength(2);
    expect(text.endsWith('"}\n  ]\n}\n')).toBe(true);

    const all = okBundle(buildBundle(spec({ contacts: [ct()], feeEnds: [fe()] }), []));
    const allText = formatBundle(all);
    expect(JSON.parse(allText)).toEqual(all);
    // 檔案裡放最後；寫入的順序見 apply-bundles.sql：在檔案之前（新的方案才不會被當成重複）
    expect(allText.indexOf('"contacts"')).toBeLessThan(allText.indexOf('"fee_ends"'));
    expect(allText).toContain('\n  ],\n  "fee_ends": [\n');
    expect(formatBundle(okBundle(buildBundle(spec({ contacts: [ct()] }), [])))).not.toContain('fee_ends');
  });

  it('管理單位與電話：接在歇業註記後面；一個場地一行；只有這一段時寫成 "files": []；沒有就不出現', () => {
    const only = okBundle(buildBundle(spec({ contacts: [ct(), ct({ name: '乙市場' })] }), []));
    const text = formatBundle(only);
    expect(JSON.parse(text)).toEqual(only);
    expect(text).toContain(
      '  "files": [],\n  "contacts": [\n    {"name":"甲市場","district_code":"10002020","manager_org":"羅東鎮公所","contact_phone":"03-954-5102","url":"https://data.gov.tw/dataset/42241","basis":',
    );
    expect(text.split('\n').filter((l) => l.startsWith('    {"name"'))).toHaveLength(2);
    expect(text.endsWith('"}\n  ]\n}\n')).toBe(true);

    const all = okBundle(buildBundle(spec({ closedVenues: [cl()], contacts: [ct()] }), []));
    const allText = formatBundle(all);
    expect(JSON.parse(allText)).toEqual(all);
    expect(allText.indexOf('"closed_venues"')).toBeLessThan(allText.indexOf('"contacts"'));
    expect(allText).toContain('\n  ],\n  "contacts": [\n');
    expect(formatBundle(okBundle(buildBundle(spec({ closedVenues: [cl()] }), [])))).not.toContain('contacts');
  });
});

// ---------------------------------------------------------------------------
// repo 裡的寫入包（會被 Supabase Deploy 的 data-apply 寫進正式資料庫）
// ---------------------------------------------------------------------------
const bundleFiles = readdirSync(DATA_DIR)
  .filter((n) => n.endsWith('.json'))
  .sort();

/** 行政區代碼 → 「縣市＋區名」（種子 01，不另抄一份）。區名會重複（東區、北區好幾個縣市都有），一定連縣市一起比 */
function readAreaNames(): Map<string, string> {
  const seed = readFileSync(join(ROOT, 'supabase/seed/01_admin_areas.sql'), 'utf8');
  const county = new Map([...seed.matchAll(/^ {2}\('(\d{5})', '([^']+)', '[^']+', '[^']+', '[a-z]+'/gm)].map((m) => [m[1]!, m[2]!]));
  return new Map([...seed.matchAll(/\('(\d{8})', '(\d{5})', '([^']+)'/g)].map((m) => [m[1]!, `${county.get(m[2]!)}${m[3]!}`]));
}

/**
 * 寫入包指的是哪一座：伺服器用「名稱＋行政區」找，這裡沒有資料庫，看地址寫的縣市＋區名。
 * 不能只看名稱：苗栗頭份、臺北中山區都有「中山市場」，後寫入的會蓋掉前面的，變成拿另一座的座標、分類去比。
 */
const inArea = <T extends { address: string }>(sameName: readonly T[] | undefined, area: string): T | undefined =>
  sameName?.find((v) => normalizeZh(v.address).includes(normalizeZh(area)));

describe('repo 裡的寫入包（supabase/data）', () => {
  it('至少有一份，而且資料夾裡只有寫入包', () => {
    expect(bundleFiles.length).toBeGreaterThan(0);
    expect(readdirSync(DATA_DIR).filter((n) => !n.endsWith('.json'))).toEqual([]);
  });

  it.each(bundleFiles)('%s：結構正確、是固定格式', (name) => {
    const text = readFileSync(join(DATA_DIR, name), 'utf8');
    const value: unknown = JSON.parse(text);
    expect(checkBundle(value, name.replace(/\.json$/, ''))).toEqual([]);
    expect(text).toBe(formatBundle(value as WriteBundle));
  });

  it.each(bundleFiles)('%s：沒有手機號碼（可能是個人電話，CLAUDE.md §8）', (name) => {
    const b = JSON.parse(readFileSync(join(DATA_DIR, name), 'utf8')) as WriteBundle;
    for (const f of b.files.filter((x) => x.entity_type === 'venues')) {
      for (const r of f.rows) {
        if (r.raw.contact_phone === undefined) continue;
        const p = parseContactPhone(String(r.raw.contact_phone));
        expect(p.kind === 'ok' && !p.phone.mobile ? 'ok' : `第 ${r.row_no} 列`).toBe('ok');
      }
    }
  });

  it('位置確認的每一個場地，都是排在前面的寫入包建立的「估計的位置」；有 from 的，from 就是前面寫入的座標（寫入順序＝檔名排序）', () => {
    // 在全新的資料庫照順序寫入時（apply-bundles.db-test.sh），每一個都要找得到、而且真的會改：
    //   沒有 from：還是估計的位置（伺服器只改估計的位置）；
    //   有 from：資料庫的座標要等於 from（伺服器小數 6 位比對；不一樣會被當成創辦人改過而不動，看起來像沒做）
    const areas = readAreaNames();
    expect(areas.get('66000020')).toBe('臺中市東區');
    const venues = new Map<string, { address: string; estimated: boolean; at: string }[]>(); // normalizeZh(場地名稱) → 每一個同名場地
    const at6 = (lng: unknown, lat: unknown): string => `${Math.round(Number(lng) * 1e6) / 1e6}, ${Math.round(Number(lat) * 1e6) / 1e6}`;
    for (const name of bundleFiles) {
      const b = JSON.parse(readFileSync(join(DATA_DIR, name), 'utf8')) as WriteBundle;
      for (const l of b.locations ?? []) {
        const same = venues.get(normalizeZh(l.name));
        // 地址寫的區和 district_code 不同的（搬到隔壁區、座標落在隔壁區）：沒有別的同名場地才認，
        // 確切的行政區由 apply-bundles.db-test.sh 在資料庫核對
        const v = inArea(same, areas.get(l.district_code) ?? '（不存在的代碼）') ?? (same?.length === 1 ? same[0] : undefined);
        const where = `${name}：「${l.name}」`;
        if (l.from === undefined) {
          expect(v?.estimated ? 'ok' : `${where}不是前面的寫入包建立的估計位置`).toBe('ok');
        } else {
          expect(
            v?.at === at6(l.from.lng, l.from.lat) ? 'ok' : `${where}的 from 不是前面的寫入包寫的座標（${v ? v.at : '沒有這個場地'}）`,
          ).toBe('ok');
        }
        // 確認完就不是估計的位置；改完的座標是之後 from 要對的座標
        if (v) Object.assign(v, { estimated: false, at: at6(l.lng, l.lat) });
      }
      for (const f of b.files.filter((x) => x.entity_type === 'venues')) {
        for (const r of f.rows) {
          const key = normalizeZh(String(r.raw.name));
          const v = { address: String(r.raw.address ?? ''), estimated: r.raw.location_estimated === true, at: at6(r.raw.lng, r.raw.lat) };
          venues.set(key, [...(venues.get(key) ?? []), v]);
        }
      }
    }
  });

  it('分類調整的每一個場地，都是排在前面的寫入包建立的、當時的分類是 from、地址在那個行政區（寫入順序＝檔名排序）', () => {
    // 在全新的資料庫照順序寫入時（apply-bundles.db-test.sh），每一個都要找得到、而且分類真的會改
    const areas = readAreaNames();
    const venues = new Map<string, { basis: string; address: string }[]>();
    for (const name of bundleFiles) {
      const b = JSON.parse(readFileSync(join(DATA_DIR, name), 'utf8')) as WriteBundle;
      for (const f of b.files.filter((x) => x.entity_type === 'venues')) {
        for (const r of f.rows) {
          const key = normalizeZh(String(r.raw.name));
          venues.set(key, [...(venues.get(key) ?? []), { basis: String(r.raw.legal_basis), address: String(r.raw.address ?? '') }]);
        }
      }
      for (const l of b.legal_bases ?? []) {
        const where = `${name}：「${l.name}」`;
        const area = areas.get(l.district_code) ?? '（不存在的代碼）';
        const same = venues.get(normalizeZh(l.name));
        expect(same ? 'ok' : `${where}不是前面的寫入包建立的場地`).toBe('ok');
        const v = inArea(same, area);
        expect(v ? 'ok' : `${where}的地址不在${area}`).toBe('ok');
        if (!v) continue;
        expect(v.basis === l.from ? 'ok' : `${where}當時的分類是 ${v.basis}，不是 ${l.from}`).toBe('ok');
        v.basis = l.to;
      }
    }
  });

  it('類型調整的每一個場地，都是排在前面的寫入包建立的、當時的類型是 from、地址在那個行政區（寫入順序＝檔名排序）', () => {
    // 在全新的資料庫照順序寫入時（apply-bundles.db-test.sh），每一個都要找得到、而且類型真的會改
    const areas = readAreaNames();
    const venues = new Map<string, { kind: string; address: string }[]>();
    for (const name of bundleFiles) {
      const b = JSON.parse(readFileSync(join(DATA_DIR, name), 'utf8')) as WriteBundle;
      for (const f of b.files.filter((x) => x.entity_type === 'venues')) {
        for (const r of f.rows) {
          // CSV 沒填類型：資料庫預設「其他」（venues.venue_kind default 'other'）
          const key = normalizeZh(String(r.raw.name));
          const kind = typeof r.raw.venue_kind === 'string' ? r.raw.venue_kind : 'other';
          venues.set(key, [...(venues.get(key) ?? []), { kind, address: String(r.raw.address ?? '') }]);
        }
      }
      for (const l of b.venue_kinds ?? []) {
        const where = `${name}：「${l.name}」`;
        const area = areas.get(l.district_code) ?? '（不存在的代碼）';
        const same = venues.get(normalizeZh(l.name));
        expect(same ? 'ok' : `${where}不是前面的寫入包建立的場地`).toBe('ok');
        const v = inArea(same, area);
        expect(v ? 'ok' : `${where}的地址不在${area}`).toBe('ok');
        if (!v) continue;
        expect(v.kind === l.from ? 'ok' : `${where}當時的類型是 ${v.kind}，不是 ${l.from}`).toBe('ok');
        v.kind = l.to;
      }
    }
  });

  it('行政區指定的每一個場地，都是排在前面的寫入包建立的、地址寫的是 to 那一區（縣市＋區名；寫入順序＝檔名排序）', () => {
    // 在全新的資料庫照順序寫入時（apply-bundles.db-test.sh），每一個都要找得到、而且改過去的區和地址一致。
    // 同名的場地可能不只一個（新竹市北區、新竹縣竹東鎮都有「中央公有零售市場」），所以用名稱＋地址找，不能只看名稱；
    // 區名也會重複（東區、北區好幾個縣市都有），所以比對「縣市＋區名」
    const seed = readFileSync(join(ROOT, 'supabase/seed/01_admin_areas.sql'), 'utf8');
    const district = new Map(
      [...seed.matchAll(/\('(\d{8})', '(\d{5})', '([^']+)'/g)].map((m) => [m[1]!, { county: m[2]!, name: m[3]! }]),
    );
    const countyName = new Map([...seed.matchAll(/^ {2}\('(\d{5})', '([^']+)', '[^']+', '[^']+', '[a-z]+'/gm)].map((m) => [m[1]!, m[2]!]));
    expect(countyName.get('63000')).toBe('臺北市');
    expect(countyName.size).toBe(22);
    const addresses = new Map<string, string[]>(); // normalizeZh(場地名稱) → 每一個同名場地的地址
    for (const name of bundleFiles) {
      const b = JSON.parse(readFileSync(join(DATA_DIR, name), 'utf8')) as WriteBundle;
      for (const f of b.files.filter((x) => x.entity_type === 'venues')) {
        for (const r of f.rows) {
          const key = normalizeZh(String(r.raw.name));
          addresses.set(key, [...(addresses.get(key) ?? []), normalizeZh(String(r.raw.address ?? ''))]);
        }
      }
      for (const l of b.districts ?? []) {
        const where = `${name}：「${l.name}」`;
        const from = district.get(l.from);
        const to = district.get(l.to);
        expect(from && to ? 'ok' : `${where}的 from、to 不是鄉鎮市區代碼`).toBe('ok');
        if (!from || !to) continue;
        const target = `${countyName.get(to.county)}${to.name}`;
        const found = (addresses.get(normalizeZh(l.name)) ?? []).some((a) => a.includes(normalizeZh(target)));
        expect(found ? 'ok' : `${where}不是前面的寫入包建立的、地址在${target}的場地`).toBe('ok');
      }
    }
  });

  it('地址改正的每一個場地，都是排在前面的寫入包建立的、當時的地址是 from、to 在 district_code 那一區（寫入順序＝檔名排序）', () => {
    // 在全新的資料庫照順序寫入時（apply-bundles.db-test.sh），每一項都要找得到、而且地址真的會改（地址不是 from 會被
    // 當成創辦人改過而不動，看起來像沒做）。同名的場地可能不只一個，所以用名稱＋當時的地址找；區名也會重複，比對「縣市＋區名」
    const seed = readFileSync(join(ROOT, 'supabase/seed/01_admin_areas.sql'), 'utf8');
    const district = new Map(
      [...seed.matchAll(/\('(\d{8})', '(\d{5})', '([^']+)'/g)].map((m) => [m[1]!, { county: m[2]!, name: m[3]! }]),
    );
    const countyName = new Map([...seed.matchAll(/^ {2}\('(\d{5})', '([^']+)', '[^']+', '[^']+', '[a-z]+'/gm)].map((m) => [m[1]!, m[2]!]));
    const venues = new Map<string, { address: string }[]>(); // normalizeZh(場地名稱) → 每一個同名場地（地址改正會換掉地址）
    for (const name of bundleFiles) {
      const b = JSON.parse(readFileSync(join(DATA_DIR, name), 'utf8')) as WriteBundle;
      for (const f of b.files.filter((x) => x.entity_type === 'venues')) {
        for (const r of f.rows) {
          const key = normalizeZh(String(r.raw.name));
          venues.set(key, [...(venues.get(key) ?? []), { address: String(r.raw.address ?? '') }]);
        }
      }
      for (const l of b.addresses ?? []) {
        const where = `${name}：「${l.name}」`;
        const d = district.get(l.district_code);
        expect(d ? 'ok' : `${where}的 district_code 不是鄉鎮市區代碼`).toBe('ok');
        if (!d) continue;
        const target = `${countyName.get(d.county)}${d.name}`;
        expect(normalizeZh(l.to).includes(normalizeZh(target)) ? 'ok' : `${where}的新地址「${l.to}」不在${target}`).toBe('ok');
        const v = (venues.get(normalizeZh(l.name)) ?? []).find((x) => normalizeZh(x.address) === normalizeZh(l.from));
        expect(v ? 'ok' : `${where}不是前面的寫入包建立的、地址是「${l.from}」的場地`).toBe('ok');
        if (v) v.address = l.to;
      }
    }
  });

  it('歇業註記的每一個場地，都是排在前面的寫入包建立的、地址在那個縣市＋行政區、狀態真的會改（寫入順序＝檔名排序）', () => {
    // 在全新的資料庫照順序寫入時（apply-bundles.db-test.sh），每一項都要真的改到狀態：找不到場地整包不寫，
    // 改成現在這個狀態（標過歇業的又標一次、沒有暫停過的恢復營業）會變成「已經是這個狀態、不動」，看起來像沒做
    const seed = readFileSync(join(ROOT, 'supabase/seed/01_admin_areas.sql'), 'utf8');
    const district = new Map(
      [...seed.matchAll(/\('(\d{8})', '(\d{5})', '([^']+)'/g)].map((m) => [m[1]!, { county: m[2]!, name: m[3]! }]),
    );
    const countyName = new Map([...seed.matchAll(/^ {2}\('(\d{5})', '([^']+)', '[^']+', '[^']+', '[a-z]+'/gm)].map((m) => [m[1]!, m[2]!]));
    const addresses = new Map<string, string[]>();
    // 行政區＋名稱 → 前面的寫入包改成的狀態；沒改過的是營業中
    const statuses = new Map<string, string>();
    for (const name of bundleFiles) {
      const b = JSON.parse(readFileSync(join(DATA_DIR, name), 'utf8')) as WriteBundle;
      for (const l of b.closed_venues ?? []) {
        const where = `${name}：「${l.name}」`;
        const d = district.get(l.district_code);
        expect(d ? 'ok' : `${where}的 district_code 不是鄉鎮市區代碼`).toBe('ok');
        if (!d) continue;
        const area = normalizeZh(`${countyName.get(d.county)}${d.name}`);
        const found = (addresses.get(normalizeZh(l.name)) ?? []).some((a) => a.includes(area));
        expect(found ? 'ok' : `${where}不是前面的寫入包建立的、地址在${countyName.get(d.county)}${d.name}的場地`).toBe('ok');
        const key = `${l.district_code}|${normalizeZh(l.name)}`;
        const target = l.to ?? 'permanently_closed';
        const now = statuses.get(key) ?? 'published';
        expect(now === target ? `${where}現在就是「${target}」，這一項不會改到東西` : 'ok').toBe('ok');
        statuses.set(key, target);
      }
      for (const f of b.files.filter((x) => x.entity_type === 'venues')) {
        for (const r of f.rows) {
          const key = normalizeZh(String(r.raw.name));
          addresses.set(key, [...(addresses.get(key) ?? []), normalizeZh(String(r.raw.address ?? ''))]);
        }
      }
    }
  });

  it('管理單位與電話的每一個場地，都是前面或同一包建立的、在那個縣市（＋行政區）、真的有要補或要改正的、不和已經有的衝突', () => {
    // 在全新的資料庫照順序寫入時（apply-bundles.db-test.sh），每一項都要真的補上：找不到場地整包不寫；已經都有了、
    // 或已經有不同的，伺服器會當成「不動」，看起來像沒做。改正的（from_phone）：現在的電話要剛好是寫錯的那一支
    const seed = readFileSync(join(ROOT, 'supabase/seed/01_admin_areas.sql'), 'utf8');
    const district = new Map(
      [...seed.matchAll(/\('(\d{8})', '(\d{5})', '([^']+)'/g)].map((m) => [m[1]!, { county: m[2]!, name: m[3]! }]),
    );
    const countyName = new Map([...seed.matchAll(/^ {2}\('(\d{5})', '([^']+)', '[^']+', '[^']+', '[a-z]+'/gm)].map((m) => [m[1]!, m[2]!]));
    type Known = { address: string; org: string; phone: string };
    const venues = new Map<string, Known[]>(); // normalizeZh(場地名稱) → 每一個同名場地現在的樣子
    const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
    for (const name of bundleFiles) {
      const b = JSON.parse(readFileSync(join(DATA_DIR, name), 'utf8')) as WriteBundle;
      // 寫入的順序：檔案 → 地址改正 → 管理單位與電話
      for (const f of b.files.filter((x) => x.entity_type === 'venues')) {
        for (const r of f.rows) {
          const key = normalizeZh(String(r.raw.name));
          const v = { address: text(r.raw.address), org: text(r.raw.manager_org), phone: text(r.raw.contact_phone) };
          venues.set(key, [...(venues.get(key) ?? []), v]);
        }
      }
      for (const l of b.addresses ?? []) {
        const v = (venues.get(normalizeZh(l.name)) ?? []).find((x) => normalizeZh(x.address) === normalizeZh(l.from));
        if (v) v.address = l.to;
      }
      for (const l of b.contacts ?? []) {
        const where = `${name}：「${l.name}」`;
        const d = district.get(l.district_code);
        expect(d ? 'ok' : `${where}的 district_code 不是鄉鎮市區代碼`).toBe('ok');
        if (!d) continue;
        const county = countyName.get(d.county)!;
        const target = `${county}${d.name}`;
        // 地址寫的鄉鎮通常就是行政區；座標落在隔壁鄉鎮的（鹿港鎮果菜市場在福興鄉）認同縣市唯一一個同名場地，
        // 確切的行政區由 apply-bundles.db-test.sh 在資料庫核對
        const sameCounty = (venues.get(normalizeZh(l.name)) ?? []).filter((x) => normalizeZh(x.address).includes(normalizeZh(county)));
        const v =
          sameCounty.find((x) => normalizeZh(x.address).includes(normalizeZh(target))) ??
          (sameCounty.length === 1 ? sameCounty[0] : undefined);
        expect(v ? 'ok' : `${where}不是前面的寫入包建立的、地址在${target}的場地`).toBe('ok');
        if (!v) continue;
        const orgClash = v.org !== '' && normalizeZh(v.org) !== normalizeZh(l.manager_org);
        if (l.from_phone !== undefined) {
          expect(v.org === '' || orgClash ? `${where}要改正電話，管理單位卻和現有的不一樣` : 'ok').toBe('ok');
          expect(v.phone === l.from_phone ? 'ok' : `${where}現在的電話不是 from_phone 那一支`).toBe('ok');
          v.phone = l.contact_phone ?? '';
          continue;
        }
        const phoneClash = v.phone !== '' && l.contact_phone !== null && v.phone !== l.contact_phone;
        expect(orgClash || phoneClash ? `${where}已經有不同的管理單位或電話` : 'ok').toBe('ok');
        expect(v.org === '' || (v.phone === '' && l.contact_phone !== null) ? 'ok' : `${where}沒有要補的`).toBe('ok');
        if (v.org === '') v.org = l.manager_org;
        if (v.phone === '') v.phone = l.contact_phone ?? '';
      }
    }
  });

  it('管理單位與電話引用的政府開放資料，「關於」頁都有標示提供機關與資料名稱（不多不少、名稱和已知資料集一致）', () => {
    // 授權條款要求標示出處；場地頁的「資料來源」不列後來補上的管理單位與電話，只有「關於」頁會寫
    const cited = new Set<number>();
    for (const name of bundleFiles) {
      const b = JSON.parse(readFileSync(join(DATA_DIR, name), 'utf8')) as WriteBundle;
      for (const l of b.contacts ?? []) {
        const id = /^https:\/\/data\.gov\.tw\/dataset\/(\d+)$/.exec(l.url)?.[1];
        if (id) cited.add(Number(id));
      }
    }
    // 沒有電話時列出的機關（localOffices.ts）也用這張清單標出處；引用機關網頁的不列（開頭一句寫了「機關的網站」）
    const offices = [...Object.values(CITY_MARKET_OFFICES), ...Object.values(COUNTY_SWITCHBOARDS)].map((o) => o.source);
    for (const id of [...offices, ...TOWN_OFFICE_PHONES.map((g) => g.dataset)]) if (typeof id === 'number') cited.add(id);
    // 公廁資料在座標出處那張清單已經列過，不重複列，只在開頭一句寫「上面列的」（attribution.test.ts 檢查真的列在上面）
    const listed = [...CONTACT_SOURCE_DATASETS, CONTACT_SOURCE_LISTED_ABOVE];
    expect(listed.map((d) => d.dataset).sort((a, b) => a - b)).toEqual([...cited].sort((a, b) => a - b));
    for (const d of listed) {
      const known = KNOWN_OPEN_DATASETS.find((k) => k.url === `https://data.gov.tw/dataset/${d.dataset}`);
      if (known) expect({ title: d.title, publisher: d.publisher }).toEqual({ title: known.title, publisher: known.publisher });
    }
  });

  it('伺服器端腳本用同一組規則（代碼格式、匯入紀錄檔名前綴）', () => {
    const sql = readFileSync(join(ROOT, 'scripts/data/apply-bundles.sql'), 'utf8');
    const sh = readFileSync(join(ROOT, 'scripts/data/apply-bundles.sh'), 'utf8');
    // JS 的 (?:…) 在 POSIX／jq 寫成 (…)、\d 寫成 [0-9]：轉換後要和兩支腳本裡的字串完全相同
    const posix = BUNDLE_ID_RE.source.replace('\\d', '[0-9]').replace('(?:', '(');
    expect(posix).toBe('^20[0-9]{6}-[a-z0-9]+(-[a-z0-9]+)*$');
    expect(sql).toContain(`'${posix}'`);
    expect(sql).toContain(`length(b ->> 'id') > ${BUNDLE_LIMITS.id}`);
    expect(sh).toContain(`test("${posix}")`);
    expect(sql).toContain(`'${BUNDLE_FILE_PREFIX}' || (f ->> 'file_name')`);
  });

  it('伺服器端腳本用同一組位置確認規則（欄位、數量、名稱與依據的長度）', () => {
    const sql = readFileSync(join(ROOT, 'scripts/data/apply-bundles.sql'), 'utf8');
    const sh = readFileSync(join(ROOT, 'scripts/data/apply-bundles.sh'), 'utf8');
    const keys = Object.keys(loc()).sort();
    expect(sql).toContain(`array[${keys.map((k) => `'${k}'`).join(', ')}]`);
    expect(sql).toContain(`jsonb_array_length(b -> 'locations') not between 1 and ${BUNDLE_LIMITS.locations}`);
    expect(sql).toContain(`char_length(f ->> 'name') not between 1 and ${BUNDLE_LIMITS.name}`);
    expect(sql).toContain(`char_length(f ->> 'basis') > ${BUNDLE_LIMITS.basis}`);
    // 只有位置確認、分類調整、類型調整、行政區指定、營業時段刪除、別名補充、攤位清單、招商、休市、地址改正、歇業註記或
    // 管理單位與電話的寫入包，jq 的格式檢查也要放行
    expect(sh).toContain(
      '((.files | length) + ((.locations // []) | length) + ((.legal_bases // []) | length) + ((.venue_kinds // []) | length) + ((.districts // []) | length) + ((.session_removals // []) | length) + ((.aliases // []) | length) + ((.descriptions // []) | length) + ((.stall_lists // []) | length) + ((.recruitments // []) | length) + ((.closures // []) | length) + ((.addresses // []) | length) + ((.closed_venues // []) | length) + ((.contacts // []) | length) + ((.fee_ends // []) | length) > 0)',
    );
  });

  it('伺服器端腳本、資料庫的 RPC 用同一組分類調整規則（欄位、數量、只收這幾種改法）', () => {
    const sql = readFileSync(join(ROOT, 'scripts/data/apply-bundles.sql'), 'utf8');
    const keys = Object.keys(lb()).sort();
    expect(sql).toContain(`array[${keys.map((k) => `'${k}'`).join(', ')}]`);
    // 分類調整與類型調整共用 vl_check_reclass（欄位、數量、名稱與依據的長度相同），分類調整多比對「from>to」
    expect(sql).toContain(`jsonb_array_length(b -> p_key) not between 1 and ${BUNDLE_LIMITS.legalBases}`);
    const list = (xs: readonly string[]) => `array[${xs.map((k) => `'${k}'`).join(', ')}]`;
    const moves = list(LEGAL_BASIS_RECLASSIFICATIONS.map(([f, t]) => `${f}>${t}`));
    const values = list([...new Set(LEGAL_BASIS_RECLASSIFICATIONS.flat())]);
    expect(sql.replace(/\s+/g, ' ')).toContain(`pg_temp.vl_check_reclass(b, 'legal_bases', '分類調整', ${values}, ${moves},`);
    expect(sql).toContain("(f ->> 'from') <> all (p_allowed)");
    expect(sql).toContain("(f ->> 'to') <> all (p_allowed)");
    expect(sql).toContain("((f ->> 'from') || '>' || (f ->> 'to')) <> all (p_pairs)");
    // 資料庫的 RPC（最新一支定義它的 migration）也只收這幾種改法；公有市場那一種只限待驗證
    const dir = join(ROOT, 'supabase/migrations');
    const latest = readdirSync(dir)
      .filter((f) => readFileSync(join(dir, f), 'utf8').includes('create or replace function public.admin_reclassify_legal_basis('))
      .sort()
      .at(-1);
    expect(latest).toBe('20261225000005_reclassify_unlicensed_vendor_zone.sql');
    const rpc = readFileSync(join(dir, latest!), 'utf8');
    expect(rpc).toContain(`v_moves constant text[] := ${moves};`);
    expect(rpc).toContain(`v_targets constant text[] := ${list([...new Set(LEGAL_BASIS_RECLASSIFICATIONS.map(([, t]) => t))].sort())};`);
    const unverifiedOnly = list(LEGAL_BASIS_UNVERIFIED_ONLY);
    expect(rpc).toContain(`v_unverified_only constant text[] := ${unverifiedOnly};`);
    // 寫入包遇到有人查證過的場地不動、只回報數量：判斷的改法和 RPC 的 v_unverified_only 相同
    expect(sql.replace(/\s+/g, ' ')).toContain(`(v_current || '>' || (l ->> 'to')) = any (${unverifiedOnly})`);
    // 寫入前檢查正式資料庫的 RPC 是不是最新這一版（舊版會擋下，整包退回卻看不出原因）：用最新加的那一種改法認
    expect(sql).toContain(`'${moves.match(/'([^']+)'\]$/)![1]}'), 0) = 0`);
  });

  it('伺服器端腳本用同一組類型調整規則（欄位、數量、資料庫 enum 的類型）', () => {
    const sql = readFileSync(join(ROOT, 'scripts/data/apply-bundles.sql'), 'utf8');
    const sh = readFileSync(join(ROOT, 'scripts/data/apply-bundles.sh'), 'utf8');
    expect(Object.keys(vk()).sort()).toEqual(Object.keys(lb()).sort());
    expect(sql).toContain(`jsonb_array_length(b -> p_key) not between 1 and ${BUNDLE_LIMITS.venueKinds}`);
    expect(BUNDLE_LIMITS.venueKinds).toBe(BUNDLE_LIMITS.legalBases);
    expect(sql).toContain("pg_temp.vl_check_reclass(b, 'venue_kinds', '類型調整',");
    expect(sql).toContain('enum_range(null::public.venue_kind)');
    expect(sql).toContain("to_regprocedure('public.admin_reclassify_venue_kind(uuid,integer,text)')");
    expect(sh).toContain('((has("venue_kinds") | not) or (.venue_kinds | type == "array"))');
    const rpc = readFileSync(join(ROOT, 'supabase/migrations/20261210000002_admin_reclassify_venue_kind.sql'), 'utf8');
    expect(rpc).toContain('enum_range(null::public.venue_kind)');
  });

  it('伺服器端腳本用同一組行政區指定規則（欄位、數量、代碼格式、走 App「改行政區」的 RPC）', () => {
    const sql = readFileSync(join(ROOT, 'scripts/data/apply-bundles.sql'), 'utf8');
    const sh = readFileSync(join(ROOT, 'scripts/data/apply-bundles.sh'), 'utf8');
    const keys = Object.keys(dc()).sort();
    expect(keys).toEqual(['basis', 'from', 'name', 'to']);
    expect(sql).toContain(`array[${keys.map((k) => `'${k}'`).join(', ')}]`);
    expect(sql).toContain(`jsonb_array_length(b -> 'districts') not between 1 and ${BUNDLE_LIMITS.districts}`);
    expect(sql).toContain(`char_length(f ->> 'name') not between 1 and ${BUNDLE_LIMITS.name}`);
    expect(sql).toContain(`char_length(f ->> 'basis') > ${BUNDLE_LIMITS.basis}`);
    expect(sql).toContain("(f ->> 'from') !~ '^[0-9]{8}$'");
    expect(sql).toContain("(f ->> 'to') !~ '^[0-9]{8}$'");
    // 同一個場地＝同一個 from＋normalize_zh 後同名（和 checkDistricts 的 normalizeZh 相同）
    expect(sql).toContain("(e ->> 'from') || '|' || public.normalize_zh(e ->> 'name')");
    // 走 App「改行政區」同一支 RPC（2 公里、同區同名、權限、稽核都由它擋）；部署前先確認它在
    expect(sql).toContain("to_regprocedure('public.admin_set_venue_district(uuid,integer,text)')");
    expect(sql).toContain("perform public.admin_set_venue_district(v_vid, v_version, l ->> 'to')");
    expect(sh).toContain('((has("districts") | not) or (.districts | type == "array"))');
  });

  it('營業時段刪除的每一個時段，都是排在前面的寫入包建立的、還沒被刪過；場地地址在那個行政區（寫入順序＝檔名排序）', () => {
    // 在全新的資料庫照順序寫入時（apply-bundles.db-test.sh），每一個都要剛好找到一個、而且是 Claude 寫入的那一筆
    const seed = readFileSync(join(ROOT, 'supabase/seed/01_admin_areas.sql'), 'utf8');
    const districtName = new Map([...seed.matchAll(/\('(\d{8})', '\d{5}', '([^']+)'/g)].map((m) => [m[1]!, m[2]!]));
    const canon = (v: unknown): string =>
      Array.isArray(v)
        ? `[${v.map(canon).join(',')}]`
        : typeof v === 'object' && v !== null
          ? `{${Object.keys(v)
              .sort()
              .map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`)
              .join(',')}}`
          : JSON.stringify(v);
    const addresses = new Map<string, string[]>();
    const sessions: { key: string; removed: boolean }[] = [];
    const sessionKey = (venue: string, type: unknown, rec: unknown, opens: unknown, closes: unknown): string =>
      [normalizeZh(venue), String(type), canon(rec), String(opens ?? null), String(closes ?? null)].join('|');
    for (const name of bundleFiles) {
      const b = JSON.parse(readFileSync(join(DATA_DIR, name), 'utf8')) as WriteBundle;
      // 刪除在同一包的檔案之前做：先比對前面的寫入包建立的時段
      for (const l of b.session_removals ?? []) {
        const where = `${name}：「${l.name}」的 ${l.session_type}`;
        const key = sessionKey(l.name, l.session_type, l.recurrence, l.opens_at, l.closes_at);
        const live = sessions.filter((x) => x.key === key && !x.removed);
        expect(live.length === 1 ? 'ok' : `${where}在前面的寫入包有 ${live.length} 個（要剛好 1 個）`).toBe('ok');
        live.forEach((x) => (x.removed = true));
        const district = districtName.get(l.district_code) ?? '（不存在的代碼）';
        const found = (addresses.get(normalizeZh(l.name)) ?? []).some((a) => a.includes(district));
        expect(found ? 'ok' : `${where}的場地地址不在${district}`).toBe('ok');
      }
      for (const f of b.files) {
        for (const r of f.rows) {
          if (f.entity_type === 'venues') {
            const key = normalizeZh(String(r.raw.name));
            addresses.set(key, [...(addresses.get(key) ?? []), String(r.raw.address ?? '')]);
          } else if (f.entity_type === 'venue_sessions') {
            const raw = r.raw;
            sessions.push({
              key: sessionKey(String(raw.venue_name), raw.session_type, raw.recurrence, raw.opens_at, raw.closes_at),
              removed: false,
            });
          }
        }
      }
    }
  });

  it('別名補充的每一個場地，都是排在前面的寫入包建立的、地址在那個行政區；要加的別名之前都沒有（寫入順序＝檔名排序）', () => {
    // 在全新的資料庫照順序寫入時（apply-bundles.db-test.sh），每一項都要真的加上別名（不是「都已經有了」）
    const seed = readFileSync(join(ROOT, 'supabase/seed/01_admin_areas.sql'), 'utf8');
    const districtName = new Map([...seed.matchAll(/\('(\d{8})', '\d{5}', '([^']+)'/g)].map((m) => [m[1]!, m[2]!]));
    const venues = new Map<string, { address: string; aliases: Set<string> }[]>();
    for (const name of bundleFiles) {
      const b = JSON.parse(readFileSync(join(DATA_DIR, name), 'utf8')) as WriteBundle;
      for (const f of b.files.filter((x) => x.entity_type === 'venues')) {
        for (const r of f.rows) {
          const key = normalizeZh(String(r.raw.name));
          const own = Array.isArray(r.raw.aliases) ? (r.raw.aliases as unknown[]).map((a) => normalizeZh(String(a))) : [];
          venues.set(key, [...(venues.get(key) ?? []), { address: String(r.raw.address ?? ''), aliases: new Set(own) }]);
        }
      }
      for (const l of b.aliases ?? []) {
        const where = `${name}：「${l.name}」`;
        const district = districtName.get(l.district_code) ?? '（不存在的代碼）';
        const matches = (venues.get(normalizeZh(l.name)) ?? []).filter((v) => v.address.includes(district));
        expect(matches.length === 1 ? 'ok' : `${where}在前面的寫入包、地址在${district}的有 ${matches.length} 個（要剛好 1 個）`).toBe(
          'ok',
        );
        const v = matches[0];
        if (!v) continue;
        for (const a of l.add) {
          expect(v.aliases.has(normalizeZh(a)) ? `${where}的「${a}」之前就有了` : 'ok').toBe('ok');
          v.aliases.add(normalizeZh(a));
        }
        expect(v.aliases.size <= 20 ? 'ok' : `${where}加完有 ${v.aliases.size} 個別名（上限 20）`).toBe('ok');
      }
    }
  });

  it('簡介更新的每一個場地，都是排在前面（或同一包的檔案）建立的、地址在那個縣市＋行政區、當時的簡介是 from（寫入順序＝檔名排序）', () => {
    // 在全新的資料庫照順序寫入時（apply-bundles.db-test.sh），每一項都要真的換掉：簡介不是 from 會被當成有人寫過別的而不動，
    // 看起來像沒做。匯入的 CSV 沒有簡介欄位，所以第一次一定是 null
    const area = readAreaNames();
    const venues = new Map<string, { address: string; description: string | null }[]>();
    for (const name of bundleFiles) {
      const b = JSON.parse(readFileSync(join(DATA_DIR, name), 'utf8')) as WriteBundle;
      for (const f of b.files.filter((x) => x.entity_type === 'venues')) {
        for (const r of f.rows) {
          const key = normalizeZh(String(r.raw.name));
          venues.set(key, [...(venues.get(key) ?? []), { address: String(r.raw.address ?? ''), description: null }]);
        }
      }
      for (const l of b.addresses ?? []) {
        const v = (venues.get(normalizeZh(l.name)) ?? []).find((x) => normalizeZh(x.address) === normalizeZh(l.from));
        if (v) v.address = l.to;
      }
      for (const l of b.descriptions ?? []) {
        const where = `${name}：「${l.name}」`;
        const target = area.get(l.district_code) ?? '（不存在的代碼）';
        const v = inArea(venues.get(normalizeZh(l.name)), target);
        expect(v ? 'ok' : `${where}不是前面的寫入包建立的、地址在${target}的場地`).toBe('ok');
        if (!v) continue;
        expect(v.description === l.from ? 'ok' : `${where}現在的簡介不是 from`).toBe('ok');
        v.description = l.to;
      }
    }
  });

  it('攤位清單、招商、休市的每一個場地，都是排在前面（或同一包的檔案）建立的、地址在那個縣市＋行政區（寫入順序＝檔名排序）', () => {
    // 在全新的資料庫照順序寫入時（apply-bundles.db-test.sh），每一個都要找得到（找不到整包不寫）。
    // 區名會重複（東區、北區好幾個縣市都有），所以比對「縣市＋區名」；攤位清單在同一包的檔案之後寫入
    const seed = readFileSync(join(ROOT, 'supabase/seed/01_admin_areas.sql'), 'utf8');
    const district = new Map(
      [...seed.matchAll(/\('(\d{8})', '(\d{5})', '([^']+)'/g)].map((m) => [m[1]!, { county: m[2]!, name: m[3]! }]),
    );
    const countyName = new Map([...seed.matchAll(/^ {2}\('(\d{5})', '([^']+)', '[^']+', '[^']+', '[a-z]+'/gm)].map((m) => [m[1]!, m[2]!]));
    const addresses = new Map<string, string[]>();
    // 行政區指定改過的場地：之後用新的區找（名稱 → 新的區代碼）
    const moved = new Map<string, string>();
    for (const name of bundleFiles) {
      const b = JSON.parse(readFileSync(join(DATA_DIR, name), 'utf8')) as WriteBundle;
      for (const f of b.files.filter((x) => x.entity_type === 'venues')) {
        for (const r of f.rows) {
          const key = normalizeZh(String(r.raw.name));
          addresses.set(key, [...(addresses.get(key) ?? []), normalizeZh(String(r.raw.address ?? ''))]);
        }
      }
      for (const g of [...(b.stall_lists ?? []), ...(b.recruitments ?? []), ...(b.closures ?? [])]) {
        for (const v of g.venues) {
          const where = `${name}：「${v.name}」`;
          const d = district.get(v.district_code);
          expect(d ? 'ok' : `${where}的 district_code 不是鄉鎮市區代碼`).toBe('ok');
          if (!d) continue;
          const target = normalizeZh(`${countyName.get(d.county)}${d.name}`);
          const found =
            (addresses.get(normalizeZh(v.name)) ?? []).some((a) => a.includes(target)) ||
            moved.get(normalizeZh(v.name)) === v.district_code;
          expect(found ? 'ok' : `${where}不是前面的寫入包建立的、地址在${countyName.get(d.county)}${d.name}的場地`).toBe('ok');
        }
      }
      for (const l of b.districts ?? []) moved.set(normalizeZh(l.name), l.to);
    }
  });

  it('攤位費方案結束的每一個方案，都是排在前面的寫入包寫的、還沒結束；攤位費檔案沒有和還在的方案同名的（寫入順序＝檔名排序）', () => {
    // 結束不了：正式寫入時整包不寫。同名的現行方案還在就又寫一個：伺服器當成重複、悄悄略過，新的金額進不去
    const seed = readFileSync(join(ROOT, 'supabase/seed/01_admin_areas.sql'), 'utf8');
    const countyName = new Map([...seed.matchAll(/^ {2}\('(\d{5})', '([^']+)', '[^']+', '[^']+', '[a-z]+'/gm)].map((m) => [m[1]!, m[2]!]));
    // 區代碼 → 「縣市＋區名」（攤位費檔案的行政區欄就是這樣寫）
    const fullName = new Map(
      [...seed.matchAll(/\('(\d{8})', '(\d{5})', '([^']+)'/g)].map((m) => [m[1]!, normalizeZh(`${countyName.get(m[2]!)}${m[3]!}`)]),
    );
    const planKey = (district: string, venue: string, label: string, scope: string) =>
      [normalizeZh(district), normalizeZh(venue), label, scope].join('|');
    const live = new Set<string>();
    for (const name of bundleFiles) {
      const b = JSON.parse(readFileSync(join(DATA_DIR, name), 'utf8')) as WriteBundle;
      // 結束方案在同一包的檔案之前做
      for (const l of b.fee_ends ?? []) {
        const key = planKey(fullName.get(l.district_code) ?? '（不存在的代碼）', l.name, l.plan_label, l.goods_scope);
        const where = `${name}：「${l.name}」的「${l.plan_label}」`;
        expect(live.delete(key) ? 'ok' : `${where}不是前面的寫入包寫的、還沒結束的方案`).toBe('ok');
      }
      for (const f of b.files.filter((x) => x.entity_type === 'stall_fee_plans')) {
        for (const r of f.rows) {
          const { venue_name: venue, district_name: district, plan_label: label, goods_scope: scope } = r.raw;
          const key = planKey(String(district), String(venue), String(label), String(scope ?? 'any'));
          expect(live.has(key) ? `${name}：「${String(venue)}」的「${String(label)}」還有同名的方案沒結束` : 'ok').toBe('ok');
          live.add(key);
        }
      }
    }
    expect(live.size).toBeGreaterThan(0);
  });

  it('招商要換掉的舊公告，都是排在前面（或同一包前面的公告）寫的、那個場地從那份公告剛好寫了一筆（寫入順序＝檔名排序）', () => {
    const rows = new Map<string, { url: string; body: string }[]>();
    for (const name of bundleFiles) {
      const b = JSON.parse(readFileSync(join(DATA_DIR, name), 'utf8')) as WriteBundle;
      for (const g of b.recruitments ?? []) {
        const url = String(g.source.url);
        for (const v of g.venues) {
          const key = `${v.district_code}|${normalizeZh(v.name)}`;
          const own = rows.get(key) ?? [];
          const body = JSON.stringify(v.recruitment);
          if (v.replaces === undefined) {
            // 內容一樣的不會多一筆
            if (!own.some((x) => x.body === body)) rows.set(key, [...own, { url, body }]);
            continue;
          }
          const old = own.filter((x) => x.url === v.replaces);
          expect(old.length === 1 ? 'ok' : `${name}：「${v.name}」從 ${v.replaces} 寫過 ${old.length} 筆招商（要剛好 1 筆）`).toBe('ok');
          rows.set(key, own.map((x) => (x.url === v.replaces ? { url, body } : x)));
        }
      }
    }
    expect(rows.size).toBeGreaterThan(0);
  });

  it('同一個場地的休市，各包之間不會重疊（重疊的那一段伺服器不寫，看起來卻像寫了；日期完全一樣的也不用再寫一次）', () => {
    const spans = new Map<string, { at: string; first: string; last: string }[]>();
    for (const name of bundleFiles) {
      const b = JSON.parse(readFileSync(join(DATA_DIR, name), 'utf8')) as WriteBundle;
      for (const g of b.closures ?? []) {
        for (const v of g.venues) {
          const key = `${v.district_code}|${normalizeZh(v.name)}`;
          const before = spans.get(key) ?? [];
          for (const c of g.periods) {
            const clash = before.find((x) => x.first <= c.last_day && c.first_day <= x.last);
            expect(clash ? `${name}：「${v.name}」${c.first_day}～${c.last_day} 和 ${clash.at} 的 ${clash.first}～${clash.last} 重疊` : 'ok').toBe('ok');
          }
          spans.set(key, [...before, ...g.periods.map((c) => ({ at: name, first: c.first_day, last: c.last_day }))]);
        }
      }
    }
  });

  it('伺服器端腳本用同一組攤位清單規則（欄位、數量、走 admin_put_stall_lists）', () => {
    const sql = readFileSync(join(ROOT, 'scripts/data/apply-bundles.sql'), 'utf8');
    const sh = readFileSync(join(ROOT, 'scripts/data/apply-bundles.sh'), 'utf8');
    const list = (xs: readonly string[]) => `array[${[...xs].sort().map((k) => `'${k}'`).join(', ')}]`;
    expect(sql).toContain(list(Object.keys(sl())));
    expect(sql).toContain(list(Object.keys(sl().source)));
    expect(sql).toContain(list(Object.keys(slv())));
    expect(sql).toContain(`jsonb_array_length(b -> 'stall_lists') not between 1 and ${BUNDLE_LIMITS.stallLists}`);
    expect(sql).toContain(`jsonb_array_length(g -> 'venues') not between 1 and ${BUNDLE_LIMITS.stallListVenues}`);
    expect(sql).toContain(`char_length(l ->> 'name') not between 1 and ${BUNDLE_LIMITS.name}`);
    // 同一組裡同一個場地＝同一區＋normalize_zh 後同名（和 checkStallLists 的 normalizeZh 相同）
    expect(sql).toContain("(e ->> 'district_code') || '|' || public.normalize_zh(e ->> 'name')");
    expect(sql).toContain("to_regprocedure('public.admin_put_stall_lists(jsonb,jsonb)')");
    expect(sql).toContain("public.admin_put_stall_lists(g -> 'source', v_lists)");
    expect(sh).toContain('((has("stall_lists") | not) or (.stall_lists | type == "array"))');
    expect(sh).toContain('((.stall_lists // []) | length)');
  });

  it('伺服器端腳本用同一組招商規則（欄位、數量、走 admin_put_recruitments）', () => {
    const sql = readFileSync(join(ROOT, 'scripts/data/apply-bundles.sql'), 'utf8');
    const sh = readFileSync(join(ROOT, 'scripts/data/apply-bundles.sh'), 'utf8');
    const list = (xs: readonly string[]) => `array[${[...xs].sort().map((k) => `'${k}'`).join(', ')}]`;
    expect(sql).toContain(list(Object.keys(rn())));
    expect(sql).toContain(list(Object.keys(rn().source)));
    expect(sql).toContain(list(Object.keys(rv())));
    expect(sql).toContain(`jsonb_array_length(b -> 'recruitments') not between 1 and ${BUNDLE_LIMITS.recruitments}`);
    expect(sql).toContain(`jsonb_array_length(g -> 'venues') not between 1 and ${BUNDLE_LIMITS.recruitmentVenues}`);
    expect(sql).toContain("return '招商同一份公告有重複的場地'");
    // replaces（要換掉的舊公告）可有可無；用「這個場地＋那份公告的網址」找，只換沒有人確認或改過的
    expect(sql).toContain("jsonb_object_keys(l - 'replaces')");
    expect(sql).toContain("not private.is_safe_https_url(l ->> 'replaces')");
    expect(sql).toContain("where r.venue_id = v_vid and r.deleted_at is null and s.url = (l ->> 'replaces')");
    expect(sql).toContain("if v_old_level <> 'unverified' then");
    expect(sql).toContain("to_regprocedure('public.admin_put_recruitments(jsonb,jsonb)')");
    expect(sql).toContain("public.admin_put_recruitments(g -> 'source', v_items)");
    expect(sh).toContain('((has("recruitments") | not) or (.recruitments | type == "array"))');
    expect(sh).toContain('((.recruitments // []) | length)');
  });

  it('伺服器端腳本用同一組休市規則（欄位、數量、走寫入包專用的 admin_put_closures、在招商之後與歇業註記、行政區指定之前）', () => {
    const sql = readFileSync(join(ROOT, 'scripts/data/apply-bundles.sql'), 'utf8');
    const sh = readFileSync(join(ROOT, 'scripts/data/apply-bundles.sh'), 'utf8');
    const list = (xs: readonly string[]) => `array[${[...xs].sort().map((k) => `'${k}'`).join(', ')}]`;
    expect(sql).toContain(list(Object.keys(closureNotice())));
    expect(sql).toContain(list(Object.keys(closureNotice().source)));
    expect(sql).toContain(list(Object.keys(closurePeriod())));
    expect(sql).toContain(list(Object.keys(closureVenue())));
    expect(sql).toContain(`jsonb_array_length(b -> 'closures') not between 1 and ${BUNDLE_LIMITS.closures}`);
    expect(sql).toContain(`jsonb_array_length(g -> 'periods') not between 1 and ${BUNDLE_LIMITS.closurePeriods}`);
    expect(sql).toContain(`return '休市每組要 1–${BUNDLE_LIMITS.closureVenues} 個場地'`);
    expect(sql).toContain("return '休市同一組有重複的場地'");
    expect(sql).toContain("to_regprocedure('public.admin_put_closures(jsonb,uuid[],jsonb)')");
    expect(sql).toContain("public.admin_put_closures(g -> 'source', v_ids, g -> 'periods')");
    // App 的「新增休市」一次一段、每一段建一筆來源，還會標成有人確認過：寫入包不能用它
    expect(sql).not.toContain('admin_add_closure(');
    const body = sql.slice(sql.indexOf('create function pg_temp.vl_apply_bundle('));
    expect(body.indexOf('pg_temp.vl_apply_closures(')).toBeGreaterThan(body.indexOf('pg_temp.vl_apply_recruitments('));
    expect(body.indexOf('pg_temp.vl_apply_closed(')).toBeGreaterThan(body.indexOf('pg_temp.vl_apply_closures('));
    expect(body.indexOf('pg_temp.vl_apply_districts(')).toBeGreaterThan(body.indexOf('pg_temp.vl_apply_closures('));
    expect(sh).toContain('((has("closures") | not) or (.closures | type == "array"))');
    expect(sh).toContain('((.closures // []) | length)');
  });

  it('伺服器端腳本用同一組營業時段刪除規則（欄位、數量、時段類型、原因長度、走 App「刪除（建錯了）」的 RPC）', () => {
    const sql = readFileSync(join(ROOT, 'scripts/data/apply-bundles.sql'), 'utf8');
    const sh = readFileSync(join(ROOT, 'scripts/data/apply-bundles.sh'), 'utf8');
    const keys = Object.keys(sr()).sort();
    // SQL 裡這個陣列換了行：比對前把連續空白縮成一個
    expect(sql.replace(/\s+/g, ' ')).toContain(`array[${keys.map((k) => `'${k}'`).join(', ')}]`);
    expect(sql).toContain(`jsonb_array_length(b -> 'session_removals') not between 1 and ${BUNDLE_LIMITS.sessionRemovals}`);
    expect(sql).toContain('enum_range(null::public.session_type)');
    expect(sql).toContain("'^([01][0-9]|2[0-3]):[0-5][0-9]$'");
    expect(sql).toContain(`char_length(private.trim_ws(f ->> 'reason')) > ${BUNDLE_LIMITS.reason}`);
    // 營業日兩邊都轉成固定寫法再比（和 App 改時段的重複檢查相同）
    expect(sql).toContain('private.normalize_recurrence(s.recurrence) = v_rule');
    // 只刪 Claude 寫入後沒動過的：版本號 1＋來源是「Claude 寫入：」的匯入紀錄
    expect(sql).toContain(`ib.file_name like '${BUNDLE_FILE_PREFIX}%'`);
    expect(sql).toContain('v_version <> 1');
    expect(sql).toContain("to_regprocedure('public.admin_delete_fact(text,uuid,integer,text)')");
    expect(sql).toContain("perform public.admin_delete_fact('venue_session', v_sid, v_version, l ->> 'reason')");
    expect(sh).toContain('((has("session_removals") | not) or (.session_removals | type == "array"))');
    const rpc = readFileSync(join(ROOT, 'supabase/migrations/20261204000008_admin_delete_fact.sql'), 'utf8');
    expect(rpc).toContain(`char_length(v_reason) > ${BUNDLE_LIMITS.reason}`);
  });

  it('伺服器端腳本用同一組別名補充規則（欄位、數量、別名長度與符號、走 App「別名與簡介」的 RPC）', () => {
    const sql = readFileSync(join(ROOT, 'scripts/data/apply-bundles.sql'), 'utf8');
    const sh = readFileSync(join(ROOT, 'scripts/data/apply-bundles.sh'), 'utf8');
    const keys = Object.keys(al()).sort();
    expect(keys).toEqual(['add', 'basis', 'district_code', 'name']);
    expect(sql).toContain(`array[${keys.map((k) => `'${k}'`).join(', ')}]`);
    expect(sql).toContain(`jsonb_array_length(b -> 'aliases') not between 1 and ${BUNDLE_LIMITS.aliases}`);
    expect(sql).toContain(`jsonb_array_length(f -> 'add') not between 1 and ${BUNDLE_LIMITS.aliasAdds}`);
    expect(sql).toContain(`char_length(a #>> '{}') > ${BUNDLE_LIMITS.alias}`);
    expect(sql).toContain("(a #>> '{}') ~ E'[,、;；，\\r\\n\\t]'");
    expect(sql).toContain("to_regprocedure('public.admin_update_venue_about(uuid,integer,text[],text)')");
    expect(sql).toContain('perform public.admin_update_venue_about(v_vid, v_version, v_new, v_desc)');
    expect(sh).toContain('((has("aliases") | not) or (.aliases | type == "array"))');
  });

  it('伺服器端腳本用同一組簡介更新規則（欄位、數量、長度、走 App「別名與簡介」的 RPC、在別名之後與管理單位之前）', () => {
    const sql = readFileSync(join(ROOT, 'scripts/data/apply-bundles.sql'), 'utf8');
    const sh = readFileSync(join(ROOT, 'scripts/data/apply-bundles.sh'), 'utf8');
    const keys = Object.keys(ds()).sort();
    expect(keys).toEqual(['basis', 'district_code', 'from', 'name', 'to', 'url']);
    expect(sql).toContain(`array[${keys.map((k) => `'${k}'`).join(', ')}]`);
    expect(sql).toContain(`jsonb_array_length(b -> 'descriptions') not between 1 and ${BUNDLE_LIMITS.descriptions}`);
    expect(sql).toContain(`char_length(x.v #>> '{}') > ${BUNDLE_LIMITS.description}`);
    expect(sql).toContain("return '簡介更新有重複的場地'");
    // 別名照原本的送（RPC 是整份換掉）：送空的會把別名洗掉，搜尋就找不到了
    expect(sql).toContain("perform public.admin_update_venue_about(v_vid, v_version, v_aliases, l ->> 'to')");
    const body = sql.slice(sql.indexOf('create function pg_temp.vl_apply_bundle('));
    const order = ['vl_apply_aliases', 'vl_apply_descriptions', 'vl_apply_contacts', 'vl_apply_districts'].map((f) =>
      body.indexOf(`pg_temp.${f}(`),
    );
    expect(order[0]).toBeGreaterThan(0);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(sh).toContain('((has("descriptions") | not) or (.descriptions | type == "array"))');
    expect(sh).toContain('((.descriptions // []) | length)');
  });

  it('伺服器端腳本用同一組地址改正規則（欄位、數量、地址長度、走 App「只改錯字」的 RPC、在位置確認之後）', () => {
    const sql = readFileSync(join(ROOT, 'scripts/data/apply-bundles.sql'), 'utf8');
    const sh = readFileSync(join(ROOT, 'scripts/data/apply-bundles.sh'), 'utf8');
    const keys = Object.keys(ad()).sort();
    expect(keys).toEqual(['basis', 'district_code', 'from', 'name', 'to']);
    expect(sql).toContain(`array[${keys.map((k) => `'${k}'`).join(', ')}]`);
    expect(sql).toContain(`jsonb_array_length(b -> 'addresses') not between 1 and ${BUNDLE_LIMITS.addresses}`);
    expect(sql).toContain(`char_length(f ->> 'from') > ${BUNDLE_LIMITS.address} or pg_catalog.char_length(f ->> 'to') > ${BUNDLE_LIMITS.address}`);
    expect(sql).toContain("(f ->> 'from') ~ E'[\\r\\n\\t]' or (f ->> 'to') ~ E'[\\r\\n\\t]'");
    expect(sql).toContain("to_regprocedure('public.admin_fix_venue_typo(uuid,integer,jsonb)')");
    expect(sql).toContain("perform public.admin_fix_venue_typo(");
    // 搬到別區的場地：同一包的位置確認先把區改好，地址改正才用新的區找得到
    const body = sql.slice(sql.indexOf('create function pg_temp.vl_apply_bundle('));
    expect(body.indexOf('pg_temp.vl_apply_locations(')).toBeGreaterThan(0);
    expect(body.indexOf('pg_temp.vl_apply_addresses(')).toBeGreaterThan(body.indexOf('pg_temp.vl_apply_locations('));
    expect(sh).toContain('((has("addresses") | not) or (.addresses | type == "array"))');
  });

  it('伺服器端腳本用同一組歇業註記規則（欄位、數量、走寫入包專用的 admin_mark_venue_closed、在招商之後與行政區指定之前）', () => {
    const sql = readFileSync(join(ROOT, 'scripts/data/apply-bundles.sql'), 'utf8');
    const sh = readFileSync(join(ROOT, 'scripts/data/apply-bundles.sh'), 'utf8');
    const list = (xs: readonly string[]) => `array[${[...xs].sort().map((k) => `'${k}'`).join(', ')}]`;
    expect(Object.keys(cl()).sort()).toEqual(['basis', 'district_code', 'name', 'source']);
    expect(sql).toContain(list(Object.keys(cl())));
    expect(sql).toContain(list(Object.keys(cl().source)));
    expect(sql).toContain(`jsonb_array_length(b -> 'closed_venues') not between 1 and ${BUNDLE_LIMITS.closedVenues}`);
    expect(sql).toContain("return '歇業註記有重複的場地'");
    expect(sql).toContain("to_regprocedure('public.admin_mark_venue_closed(uuid,integer,jsonb)')");
    expect(sql).toContain("public.admin_mark_venue_closed(v_vid, v_version, l -> 'source')");
    // 暫停營業、恢復營業：另一支寫入包專用的函式；true 是暫停
    expect(sql).toContain("to_regprocedure('public.admin_mark_venue_paused(uuid,integer,boolean,jsonb)')");
    expect(sql).toContain("public.admin_mark_venue_paused(v_vid, v_version, v_to = 'temporarily_closed', l -> 'source')");
    // App「下架」的 RPC 會把可信度標成有人確認過、寫上確認時間：寫入包不能用它
    expect(sql).not.toContain('admin_set_venue_operating_status(');
    // 同一包裡先寫的都還找得到；行政區指定改區之前，用原本的區找場地
    const body = sql.slice(sql.indexOf('create function pg_temp.vl_apply_bundle('));
    expect(body.indexOf('pg_temp.vl_apply_recruitments(')).toBeGreaterThan(0);
    expect(body.indexOf('pg_temp.vl_apply_closed(')).toBeGreaterThan(body.indexOf('pg_temp.vl_apply_recruitments('));
    expect(body.indexOf('pg_temp.vl_apply_districts(')).toBeGreaterThan(body.indexOf('pg_temp.vl_apply_closed('));
    expect(sh).toContain('((has("closed_venues") | not) or (.closed_venues | type == "array"))');
    expect(sh).toContain('((.closed_venues // []) | length)');
  });

  it('伺服器端腳本用同一組管理單位與電話規則（欄位、數量、走寫入包專用的 admin_fill_venue_contact、在別名之後與行政區指定之前）', () => {
    const sql = readFileSync(join(ROOT, 'scripts/data/apply-bundles.sql'), 'utf8');
    const sh = readFileSync(join(ROOT, 'scripts/data/apply-bundles.sh'), 'utf8');
    const list = (xs: readonly string[]) => `array[${[...xs].sort().map((k) => `'${k}'`).join(', ')}]`;
    expect(Object.keys(ct()).sort()).toEqual(['basis', 'contact_phone', 'district_code', 'manager_org', 'name', 'url']);
    expect(sql).toContain(list(Object.keys(ct())));
    expect(sql).toContain(`jsonb_array_length(b -> 'contacts') not between 1 and ${BUNDLE_LIMITS.contacts}`);
    expect(sql).toContain("return '管理單位與電話有重複的場地'");
    expect(sql).toContain("to_regprocedure('public.admin_fill_venue_contact(uuid,integer,jsonb)')");
    expect(sql).toContain('public.admin_fill_venue_contact(v_vid, v_version,');
    // 改正寫錯的電話（from_phone）：走寫入包專用的 admin_correct_venue_phone，只改寫入包自己寫的
    expect(sql).toContain("jsonb_object_keys(f - 'from_phone')");
    expect(sql).toContain("to_regprocedure('public.admin_correct_venue_phone(uuid,integer,text,text)')");
    expect(sql).toContain("public.admin_correct_venue_phone(v_vid, v_version, l ->> 'from_phone', l ->> 'contact_phone')");
    // App「修改基本資料」的 RPC 會把可信度標成有人確認過、換掉來源：寫入包不能用它
    expect(sql).not.toContain('admin_update_venue(');
    // 同一包裡先匯入的場地找得到；行政區指定改區之前，用原本的區找場地
    const body = sql.slice(sql.indexOf('create function pg_temp.vl_apply_bundle('));
    const order = ['vl_apply_aliases', 'vl_apply_contacts', 'vl_apply_stall_lists', 'vl_apply_districts'].map((f) =>
      body.indexOf(`pg_temp.${f}(`),
    );
    expect(order[0]).toBeGreaterThan(0);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(sh).toContain('((has("contacts") | not) or (.contacts | type == "array"))');
  });

  it('伺服器端腳本用同一組攤位費方案結束規則（欄位、數量、長度、走寫入包專用的 admin_end_fee_plan、在檔案之前）', () => {
    const sql = readFileSync(join(ROOT, 'scripts/data/apply-bundles.sql'), 'utf8');
    const sh = readFileSync(join(ROOT, 'scripts/data/apply-bundles.sh'), 'utf8');
    const rpc = readFileSync(join(ROOT, 'supabase/migrations/20261225000002_bundle_updates.sql'), 'utf8');
    const list = (xs: readonly string[]) => `array[${[...xs].sort().map((k) => `'${k}'`).join(', ')}]`;
    expect(Object.keys(fe()).sort()).toEqual(['district_code', 'goods_scope', 'name', 'plan_label', 'reason']);
    expect(sql).toContain(list(Object.keys(fe())));
    expect(sql).toContain(`jsonb_array_length(b -> 'fee_ends') not between 1 and ${BUNDLE_LIMITS.feeEnds}`);
    expect(sql).toContain(`pg_catalog.char_length(f ->> 'plan_label') > ${FEE_PLAN_LIMITS.planLabel}`);
    expect(sql).toContain('enum_range(null::public.goods_scope)');
    expect(sql).toContain("return '攤位費方案結束有重複的方案'");
    // 只動 Claude 寫入後沒人確認或改過的
    expect(sql).toContain("if v_version <> 1 or v_level <> 'unverified' then");
    expect(sql).toContain("to_regprocedure('public.admin_end_fee_plan(uuid,integer)')");
    expect(sql).toContain('public.admin_end_fee_plan(v_pid, v_version)');
    // 還沒生效過就刪掉的原因是 RPC 寫的；腳本靠它分辨「之前的寫入包刪的」和「創辦人刪的」，兩邊要一字不差
    const removedReason = /deleted_reason = '([^']+)'/.exec(rpc)?.[1];
    expect(removedReason).toBeTruthy();
    expect(sql).toContain(`p.deleted_reason = '${removedReason}'`);
    // App「修改攤位費」的 RPC 會把可信度標成有人確認過：寫入包不能用它
    expect(sql).not.toContain('admin_replace_fee_plan(');
    // 在同一包的檔案之前：同名的現行方案還在，新的會被當成重複而略過
    const body = sql.slice(sql.indexOf('create function pg_temp.vl_apply_bundle('));
    expect(body.indexOf('pg_temp.vl_apply_fee_ends(')).toBeGreaterThan(0);
    expect(body.indexOf('pg_temp.vl_import_file(')).toBeGreaterThan(body.indexOf('pg_temp.vl_apply_fee_ends('));
    expect(sh).toContain('((has("fee_ends") | not) or (.fee_ends | type == "array"))');
    expect(sh).toContain('((.fee_ends // []) | length)');
  });
});
