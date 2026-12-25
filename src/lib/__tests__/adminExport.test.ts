/**
 * CSV 匯出（純函式＋分頁迴圈）：回傳格式檢查、每一種檔案的格子、場地「匯出後不改任何值再匯入，結果相同」、
 * 營業時段與攤位費的 CSV 不失真、防公式注入的 ' 匯入時還原、分頁與重試、停止、伺服器出錯時不無限迴圈；
 * 比對用的全部場地總表（營業時段一格的寫法、期間後綴、狀態與來源寫法）與縣市摘要（類型欄、件數）。
 */
import { describe, expect, it, jest } from '@jest/globals';

import { ADMIN_ERROR_MESSAGES, AdminApiError } from '@/lib/adminError';
import { VENUE_KINDS } from '@/constants/kinds';
import {
  EXPORT_FORMAT_MESSAGE,
  EXPORT_HEADERS,
  EXPORT_KIND_ORDER,
  EXPORT_KINDS,
  EXPORT_PROBLEM_MESSAGES,
  ExportFormatError,
  ExportProblem,
  OVERVIEW_NO_SESSIONS,
  countyCells,
  exportErrorInfo,
  exportFileName,
  exportProgressText,
  exportResultText,
  feePlanRecords,
  overviewCells,
  overviewSessionText,
  overviewSessionsText,
  overviewSourceText,
  pageRecords,
  parseExportPage,
  periodState,
  runExport,
  sessionCells,
  venueCells,
  type ExportKind,
  type ExportPage,
  type ExportSink,
} from '@/lib/adminExport';
import { decodeCsvBytes } from '@/lib/csvFile';
import { csvCell, parseCsv } from '@/lib/csvParse';
import { VENUE_IMPORT_COLUMNS, prepareVenueImport } from '@/lib/importVenueCsv';
import { QueueAbortError } from '@/lib/requestQueue';

const TODAY = '2026-12-04';

const VENUE = {
  short_id: 'k7m2q9xa',
  name: '東區測試市場',
  venue_kind: 'public_market',
  legal_basis: 'public_market',
  address: '臺中市東區測試路 1 號',
  manager_org: '臺中市政府經濟發展局',
  contact_phone: '04-2222-3333 轉 123',
  lng: 120.697035,
  lat: 24.137335,
  aliases: ['東區市場', '測試市場'],
  website_url: 'https://www.taichung.gov.tw/market',
  social_url: 'https://www.facebook.com/market',
  county_name: '臺中市',
  district_name: '東區',
  status: 'published',
  verification_level: 'official_confirmed',
  verified_on: '2026-12-01',
  source_title: '公有零售市場一覽表',
  source_url: 'https://data.gov.tw/dataset/1',
};

/** 幾乎都是空的：草稿、合法性未查證、類型其他、沒有行政區 */
const VENUE_MINIMAL = {
  ...VENUE,
  short_id: 'p3n8w2zr',
  name: '西屯草稿市集',
  venue_kind: 'other',
  legal_basis: 'unknown',
  address: null,
  manager_org: null,
  contact_phone: null,
  lng: 120.5,
  lat: 24.1,
  aliases: [],
  website_url: null,
  social_url: null,
  county_name: null,
  district_name: null,
  status: 'draft',
  verification_level: 'unverified',
  verified_on: null,
  source_title: null,
  source_url: null,
};

/** 會被試算表當成公式的開頭、逗號、引號、本來就以 ' 開頭 */
const VENUE_TRICKY = {
  ...VENUE,
  short_id: 'z9y8x7w6',
  name: '=HYPERLINK("https://x.example","點我")',
  venue_kind: 'night_market',
  legal_basis: 'licensed_night_market',
  address: '+886 臺中市, "北區"',
  manager_org: '@夜市自治會',
  aliases: ['-夜市', '=1', "'+2"],
  status: 'temporarily_closed',
  verification_level: 'community_reported',
};

const VENUE_QUOTE_FIRST = { ...VENUE, short_id: 'q1q1q1q1', name: "'=不是公式", status: 'permanently_closed' };

const SESSION = {
  venue_short_id: 'k7m2q9xa',
  venue_name: '東區測試市場',
  district_name: '東區',
  session_type: 'night_market',
  recurrence: { kind: 'weekly', byday: [5, 6] },
  opens_at: '17:00',
  closes_at: '01:00',
  valid_from: '2026-01-01',
  valid_until: '2026-12-01',
  note: '颱風天休市',
  verification_level: 'staff_verified',
  verified_on: '2026-11-30',
  source_title: '自治會公告',
  source_url: null,
};

const FEE = {
  venue_short_id: 'k7m2q9xa',
  venue_name: '東區測試市場',
  district_name: '東區',
  plan_label: '固定攤',
  goods_scope: 'food',
  stall_width_m: 2.5,
  stall_depth_m: 3,
  size_note: '含走道',
  power_available: true,
  water_available: null,
  restrictions: '不可用明火',
  note: null,
  valid_from: '2026-01-01',
  valid_until: null,
  verification_level: 'official_confirmed',
  verified_on: '2026-12-01',
  source_title: '市場管理自治條例',
  source_url: 'https://law.taichung.gov.tw/1',
  components: [
    { component: 'rent', amount_min: 2500, amount_max: 3000, pct_min: null, pct_max: null, unit: 'per_month', refundable: false, note: null },
    { component: 'deposit', amount_min: 5000, amount_max: null, pct_min: null, pct_max: null, unit: 'one_time', refundable: true, note: '退租時退還' },
    { component: 'commission', amount_min: null, amount_max: null, pct_min: 5, pct_max: 8.5, unit: null, refundable: false, note: null },
  ],
};

/** 總表的營業時段（伺服器只給現行與還沒開始的；順序是伺服器排好的） */
const OV_MORNING = {
  session_type: 'morning_market',
  recurrence: { kind: 'daily', except_byday: [1] },
  opens_at: '06:00',
  closes_at: '12:30',
  closes_next_day: false,
  valid_from: '2026-01-01',
  valid_until: null,
};
/** 跨午夜、已經開始、有結束日 */
const OV_NIGHT = {
  session_type: 'night_market',
  recurrence: { kind: 'weekly', byday: [5, 6] },
  opens_at: '17:00',
  closes_at: '01:00',
  closes_next_day: true,
  valid_from: null,
  valid_until: '2027-01-01',
};
/** 還沒開始、有結束日 */
const OV_FAIR = {
  session_type: 'weekend_fair',
  recurrence: { kind: 'weekly', byday: [6, 7] },
  opens_at: '10:00',
  closes_at: '18:00',
  closes_next_day: false,
  valid_from: '2027-01-01',
  valid_until: '2027-03-01',
};
/** 還沒開始、沒有結束日、沒有時間 */
const OV_TEMPLE = {
  session_type: 'temple_fair',
  recurrence: { kind: 'lunar_monthly', days: [1, 15] },
  opens_at: null,
  closes_at: null,
  closes_next_day: false,
  valid_from: '2027-02-01',
  valid_until: null,
};

const OVERVIEW = {
  short_id: 'k7m2q9xa',
  name: '東區測試市場',
  aliases: ['東區市場', '測試市場'],
  venue_kind: 'public_market',
  legal_basis: 'public_market',
  county_name: '臺中市',
  district_name: '東區',
  address: '臺中市東區測試路 1 號',
  status: 'published',
  location_estimated: false,
  lng: 120.697035,
  lat: 24.137335,
  sessions: [OV_MORNING, OV_NIGHT, OV_FAIR, OV_TEMPLE],
  stall_total: 90,
  fee_plans: 2,
  open_recruitments: 1,
  verification_level: 'official_confirmed',
  verified_on: '2026-12-01',
  source_title: '公有零售市場一覽表',
  source_publisher: '臺中市政府經濟發展局',
  source_url: 'https://data.gov.tw/dataset/1',
};

/** 草稿、估計位置、合法性未查證、沒有時段／清單／攤位費／招商／來源 */
const OVERVIEW_MINIMAL = {
  ...OVERVIEW,
  short_id: 'p3n8w2zr',
  name: '西屯草稿市集',
  aliases: [],
  venue_kind: 'other',
  legal_basis: 'unknown',
  county_name: null,
  district_name: null,
  address: null,
  status: 'draft',
  location_estimated: true,
  lng: 120.5,
  lat: 24.1,
  sessions: [],
  stall_total: null,
  fee_plans: 0,
  open_recruitments: 0,
  verification_level: 'unverified',
  verified_on: null,
  source_title: null,
  source_publisher: null,
  source_url: null,
};

const ZERO_KINDS = Object.fromEntries(Object.keys(VENUE_KINDS).map((k) => [k, 0]));

const COUNTY = {
  county_code: '66000',
  county_name: '臺中市',
  total: 12,
  published: 8,
  draft: 2,
  temporarily_closed: 1,
  permanently_closed: 1,
  location_estimated: 3,
  // 照資料庫 enum 的順序以外的順序給（jsonb 的鍵沒有順序）：欄位要照類型順序排，不是照伺服器給的順序
  kinds: {
    other: 1,
    night_market: 4,
    public_market: 5,
    event_ground: 0,
    private_market: 2,
    shopping_district: 0,
    fair_ground: 0,
    temple: 0,
    tourist_spot: 0,
  },
  night_market_any: 5,
  with_sessions: 7,
  with_stall_list: 3,
  with_fees: 1,
  recruiting: 1,
  legal_unknown: 2,
  districts_with_venues: 6,
  district_count: 29,
};

/** 還沒有資料的縣市也有一列（全部 0） */
const COUNTY_EMPTY = {
  ...COUNTY,
  county_code: '09007',
  county_name: '連江縣',
  total: 0,
  published: 0,
  draft: 0,
  temporarily_closed: 0,
  permanently_closed: 0,
  location_estimated: 0,
  kinds: ZERO_KINDS,
  night_market_any: 0,
  with_sessions: 0,
  with_stall_list: 0,
  with_fees: 0,
  recruiting: 0,
  legal_unknown: 0,
  districts_with_venues: 0,
  district_count: 4,
};

function page(kind: ExportKind, rows: unknown[], next: string | null = null, total = rows.length): ExportPage {
  return parseExportPage(kind, { rows, next, total });
}

/** 和 iOS 一樣：檔案開頭有 BOM，一頁一頁接在後面 */
function memorySink() {
  const state = { content: '', calls: [] as string[] };
  const sink: ExportSink = {
    begin: async (text) => {
      state.calls.push('begin');
      state.content = '﻿' + text;
    },
    append: async (text) => {
      state.calls.push('append');
      state.content += text;
    },
  };
  return { state, sink };
}

/** 假的伺服器：pages[i] 是第 i 頁的資料，next 是 'p1'、'p2'…；記下每次讀哪一頁 */
function fakeServer(kind: ExportKind, pages: unknown[][], total = pages.flat().length) {
  const seen: (string | null)[] = [];
  const fetchPage = async (after: string | null, signal?: AbortSignal): Promise<ExportPage> => {
    if (signal?.aborted) throw new QueueAbortError();
    seen.push(after);
    const i = after === null ? 0 : Number(after.slice(1));
    return page(kind, pages[i] ?? [], i + 1 < pages.length ? `p${i + 1}` : null, total);
  };
  return { fetchPage, seen };
}

/** 檔案內容（含 BOM）→ 和「CSV 匯入」一樣解碼、解析，拿到標題與每一列的格子 */
function readCsv(content: string): { header: string[]; rows: string[][] } {
  const decoded = decodeCsvBytes(new TextEncoder().encode(content));
  if (!decoded.ok) throw new Error(decoded.message);
  const parsed = parseCsv(decoded.text, 10_000);
  if (!parsed.ok) throw new Error(parsed.problem);
  return { header: parsed.header, rows: parsed.rows.map((r) => r.cells) };
}

async function caught(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error('預期失敗但成功了');
}

const NETWORK = () => new AdminApiError('匯出場地失敗（無狀態碼）', 0, null, null);
const noSleep = async () => {};

describe('標題列', () => {
  it('場地的前 11 欄就是匯入範本，後面附代碼、行政區、狀態、可信度與來源', () => {
    expect(EXPORT_HEADERS.venues.slice(0, 11)).toEqual(VENUE_IMPORT_COLUMNS.map((c) => c.label));
    expect(EXPORT_HEADERS.venues.slice(11)).toEqual([
      '代碼',
      '縣市',
      '行政區',
      '狀態',
      '可信度',
      '最後確認',
      '資料來源',
      '來源網址',
    ]);
  });

  it('每一種檔案的每一列格數都和標題一樣（Excel 才不會錯欄）', () => {
    const cases: [ExportKind, unknown[]][] = [
      ['overview', [OVERVIEW, OVERVIEW_MINIMAL]],
      ['counties', [COUNTY, COUNTY_EMPTY]],
      ['venues', [VENUE, VENUE_MINIMAL]],
      ['sessions', [SESSION, { ...SESSION, opens_at: null, closes_at: null, note: null }]],
      ['fees', [FEE, { ...FEE, components: [] }]],
    ];
    for (const [kind, rows] of cases) {
      const records = pageRecords(page(kind, rows), TODAY);
      expect(records.length).toBeGreaterThan(0);
      for (const r of records) expect(r).toHaveLength(EXPORT_HEADERS[kind].length);
    }
  });

  it('總表：19 欄（和 #231 手動匯出的檔同樣的前 8 欄）', () => {
    expect(EXPORT_HEADERS.overview).toHaveLength(19);
    expect(EXPORT_HEADERS.overview.slice(0, 8)).toEqual([
      '縣市',
      '鄉鎮市區',
      '名稱',
      '別名',
      '場地類型',
      '合法性',
      '營業時段',
      '地址',
    ]);
  });

  it('縣市摘要：每一種場地類型各一欄（照資料庫的順序），前面加「類型：」免得和合法性搞混', () => {
    const kindCols = EXPORT_HEADERS.counties.filter((h) => h.startsWith('類型：'));
    expect(kindCols).toEqual(Object.values(VENUE_KINDS).map((k) => `類型：${k.label}`));
    expect(kindCols).toHaveLength(9);
    expect(new Set(EXPORT_HEADERS.counties).size).toBe(EXPORT_HEADERS.counties.length);
  });

  it('沒有內部欄位的欄名', () => {
    const all = Object.values(EXPORT_HEADERS).flat().join(',');
    for (const internal of ['created_by', 'deleted_reason', '刪除原因', '建立者', '內部備註', 'id']) {
      expect(all).not.toContain(internal);
    }
  });
});

describe('parseExportPage（回傳格式）', () => {
  it('三種資料的正常回傳', () => {
    const v = page('venues', [VENUE], 'p1', 3);
    expect(v).toMatchObject({ kind: 'venues', total: 3, next: 'p1' });
    expect(v.rows[0]).toMatchObject({ shortId: 'k7m2q9xa', venueKind: 'public_market', lng: 120.697035, aliases: ['東區市場', '測試市場'] });
    const s = page('sessions', [SESSION]);
    expect(s.rows[0]).toMatchObject({ sessionType: 'night_market', recurrence: { kind: 'weekly', byday: [5, 6] }, opensAt: '17:00' });
    const f = page('fees', [FEE]);
    expect(f.rows[0]).toMatchObject({ planLabel: '固定攤', powerAvailable: true, waterAvailable: null });
    if (f.kind === 'fees') expect(f.rows[0]?.components).toHaveLength(3);
  });

  it('總表、縣市摘要的正常回傳', () => {
    const o = page('overview', [OVERVIEW, OVERVIEW_MINIMAL], 'p1', 822);
    expect(o).toMatchObject({ kind: 'overview', total: 822, next: 'p1' });
    if (o.kind !== 'overview') throw new Error('kind');
    expect(o.rows[0]).toMatchObject({
      shortId: 'k7m2q9xa',
      countyName: '臺中市',
      locationEstimated: false,
      stallTotal: 90,
      feePlans: 2,
      openRecruitments: 1,
      sourcePublisher: '臺中市政府經濟發展局',
    });
    expect(o.rows[0]?.sessions[1]).toEqual({
      sessionType: 'night_market',
      recurrence: { kind: 'weekly', byday: [5, 6] },
      opensAt: '17:00',
      closesAt: '01:00',
      closesNextDay: true,
      validFrom: null,
      validUntil: '2027-01-01',
    });
    expect(o.rows[1]).toMatchObject({ stallTotal: null, sessions: [], locationEstimated: true, legalBasis: 'unknown' });

    const c = page('counties', [COUNTY, COUNTY_EMPTY], null, 22);
    expect(c).toMatchObject({ kind: 'counties', total: 22, next: null });
    if (c.kind !== 'counties') throw new Error('kind');
    expect(c.rows[0]).toMatchObject({ countyCode: '66000', total: 12, temporarilyClosed: 1, districtCount: 29 });
    expect(c.rows[0]?.kinds).toEqual({
      public_market: 5,
      private_market: 2,
      night_market: 4,
      shopping_district: 0,
      fair_ground: 0,
      temple: 0,
      tourist_spot: 0,
      event_ground: 0,
      other: 1,
    });
  });

  it('縣市摘要：伺服器多給的類型（例：日後新增的類型、App 還沒更新）不會多出欄位', () => {
    const c = page('counties', [{ ...COUNTY, kinds: { ...COUNTY.kinds, flea_market: 7 } }]);
    if (c.kind !== 'counties') throw new Error('kind');
    expect(Object.keys(c.rows[0]!.kinds)).toEqual(Object.keys(VENUE_KINDS));
    expect(countyCells(c.rows[0]!)).toHaveLength(EXPORT_HEADERS.counties.length);
  });

  it('伺服器多給的欄位（例：內部欄位）不會出現在 CSV', () => {
    const leaked = { ...VENUE, created_by: '8a6e0f6c-0000-4000-8000-00000000dead', deleted_reason: '內部原因', note: '內部備註：不能匯出' };
    const cells = pageRecords(page('venues', [leaked]), TODAY).flat().join(',');
    expect(cells).not.toContain('8a6e0f6c-0000-4000-8000-00000000dead');
    expect(cells).not.toContain('內部');
  });

  const bad: [string, ExportKind, unknown][] = [
    ['不是物件', 'venues', null],
    ['rows 不是陣列', 'venues', { rows: {}, next: null, total: 0 }],
    ['next 是空字串（下一頁會從頭讀）', 'venues', { rows: [], next: '', total: 0 }],
    ['next 是數字', 'venues', { rows: [], next: 5, total: 0 }],
    ['total 是負數', 'venues', { rows: [], next: null, total: -1 }],
    ['total 不是整數', 'venues', { rows: [], next: null, total: 1.5 }],
    ['total 是文字', 'venues', { rows: [], next: null, total: '1' }],
    ['場地少了名稱', 'venues', { rows: [{ ...VENUE, name: undefined }], next: null, total: 1 }],
    ['場地類型不認得', 'venues', { rows: [{ ...VENUE, venue_kind: 'flea' }], next: null, total: 1 }],
    ['合法性不認得', 'venues', { rows: [{ ...VENUE, legal_basis: 'ok' }], next: null, total: 1 }],
    ['經度是文字', 'venues', { rows: [{ ...VENUE, lng: '120.69' }], next: null, total: 1 }],
    ['別名不是陣列', 'venues', { rows: [{ ...VENUE, aliases: null }], next: null, total: 1 }],
    ['別名裡有數字', 'venues', { rows: [{ ...VENUE, aliases: ['甲', 1] }], next: null, total: 1 }],
    ['狀態不認得', 'venues', { rows: [{ ...VENUE, status: 'gone' }], next: null, total: 1 }],
    ['可信度不認得', 'venues', { rows: [{ ...VENUE, verification_level: 'sure' }], next: null, total: 1 }],
    ['確認日期格式不對', 'venues', { rows: [{ ...VENUE, verified_on: '2026/12/01' }], next: null, total: 1 }],
    ['時段類型不認得', 'sessions', { rows: [{ ...SESSION, session_type: 'brunch' }], next: null, total: 1 }],
    ['營業日格式不對', 'sessions', { rows: [{ ...SESSION, recurrence: { kind: 'weekly', byday: [] } }], next: null, total: 1 }],
    ['時間有秒（要 HH:MM）', 'sessions', { rows: [{ ...SESSION, opens_at: '17:00:00' }], next: null, total: 1 }],
    ['適用迄日格式不對', 'sessions', { rows: [{ ...SESSION, valid_until: 'infinity' }], next: null, total: 1 }],
    ['少了場地代碼', 'sessions', { rows: [{ ...SESSION, venue_short_id: null }], next: null, total: 1 }],
    ['品項不認得', 'fees', { rows: [{ ...FEE, goods_scope: 'pets' }], next: null, total: 1 }],
    ['有電是文字', 'fees', { rows: [{ ...FEE, power_available: 'true' }], next: null, total: 1 }],
    ['費用項目不是陣列', 'fees', { rows: [{ ...FEE, components: null }], next: null, total: 1 }],
    [
      '費用項目同時有金額與百分比',
      'fees',
      { rows: [{ ...FEE, components: [{ ...FEE.components[0], pct_min: 5 }] }], next: null, total: 1 },
    ],
    [
      '費用項目沒有金額也沒有百分比',
      'fees',
      { rows: [{ ...FEE, components: [{ ...FEE.components[0], amount_min: null }] }], next: null, total: 1 },
    ],
    [
      '費用單位不認得',
      'fees',
      { rows: [{ ...FEE, components: [{ ...FEE.components[0], unit: 'per_hour' }] }], next: null, total: 1 },
    ],
    [
      '可退還不是布林',
      'fees',
      { rows: [{ ...FEE, components: [{ ...FEE.components[1], refundable: null }] }], next: null, total: 1 },
    ],
    ['總表：少了位置待確認', 'overview', { rows: [{ ...OVERVIEW, location_estimated: undefined }], next: null, total: 1 }],
    ['總表：位置待確認是文字', 'overview', { rows: [{ ...OVERVIEW, location_estimated: 'false' }], next: null, total: 1 }],
    ['總表：營業時段不是陣列', 'overview', { rows: [{ ...OVERVIEW, sessions: null }], next: null, total: 1 }],
    [
      '總表：時段的隔天收攤不是布林（null 會被當成當天收攤）',
      'overview',
      { rows: [{ ...OVERVIEW, sessions: [{ ...OV_NIGHT, closes_next_day: null }] }], next: null, total: 1 },
    ],
    [
      '總表：時段類型不認得',
      'overview',
      { rows: [{ ...OVERVIEW, sessions: [{ ...OV_NIGHT, session_type: 'brunch' }] }], next: null, total: 1 },
    ],
    [
      '總表：時段的營業日格式不對',
      'overview',
      { rows: [{ ...OVERVIEW, sessions: [{ ...OV_NIGHT, recurrence: { kind: 'weekly', byday: [] } }] }], next: null, total: 1 },
    ],
    [
      '總表：時段的適用迄日格式不對',
      'overview',
      { rows: [{ ...OVERVIEW, sessions: [{ ...OV_NIGHT, valid_until: 'infinity' }] }], next: null, total: 1 },
    ],
    ['總表：攤數是文字', 'overview', { rows: [{ ...OVERVIEW, stall_total: '90' }], next: null, total: 1 }],
    ['總表：攤位費方案數是負數', 'overview', { rows: [{ ...OVERVIEW, fee_plans: -1 }], next: null, total: 1 }],
    ['總表：招商筆數是 null', 'overview', { rows: [{ ...OVERVIEW, open_recruitments: null }], next: null, total: 1 }],
    ['總表：發布單位是數字', 'overview', { rows: [{ ...OVERVIEW, source_publisher: 1 }], next: null, total: 1 }],
    ['總表：狀態不認得', 'overview', { rows: [{ ...OVERVIEW, status: 'gone' }], next: null, total: 1 }],
    ['總表：緯度是 null', 'overview', { rows: [{ ...OVERVIEW, lat: null }], next: null, total: 1 }],
    ['縣市摘要：少了縣市名稱', 'counties', { rows: [{ ...COUNTY, county_name: null }], next: null, total: 1 }],
    ['縣市摘要：合計是文字', 'counties', { rows: [{ ...COUNTY, total: '12' }], next: null, total: 1 }],
    ['縣市摘要：件數不是整數', 'counties', { rows: [{ ...COUNTY, recruiting: 0.5 }], next: null, total: 1 }],
    ['縣市摘要：少了鄉鎮總數', 'counties', { rows: [{ ...COUNTY, district_count: undefined }], next: null, total: 1 }],
    ['縣市摘要：類型不是物件', 'counties', { rows: [{ ...COUNTY, kinds: [5, 2] }], next: null, total: 1 }],
    [
      '縣市摘要：少了一種類型（分不出 0 個還是沒算）',
      'counties',
      { rows: [{ ...COUNTY, kinds: { ...COUNTY.kinds, temple: undefined } }], next: null, total: 1 },
    ],
    ['縣市摘要：類型件數是負數', 'counties', { rows: [{ ...COUNTY, kinds: { ...COUNTY.kinds, other: -1 } }], next: null, total: 1 }],
  ];
  it.each(bad)('%s → ExportFormatError（整個匯出停下來，不輸出缺欄位的檔案）', (_name, kind, raw) => {
    expect(() => parseExportPage(kind, raw)).toThrow(ExportFormatError);
  });
});

describe('總表的格子', () => {
  it('一個場地一列：類型、合法性寫中文；營業時段一格；招商、攤位清單、攤位費寫數量；座標到小數 6 位', () => {
    const [cells] = pageRecords(page('overview', [OVERVIEW]), TODAY);
    expect(cells).toEqual([
      '臺中市',
      '東區',
      '東區測試市場',
      '東區市場、測試市場',
      '公有市場',
      '公有市場',
      '早市 每天（週一公休） 06:00–12:30；' +
        '夜市 每週五、六 17:00–翌日01:00（至 2026/12/31）；' +
        '假日市集 每週六、日 10:00–18:00（2027/01/01 至 2027/02/28）；' +
        '廟會 農曆每月初一、十五 時間未提供（2027/02/01 起）',
      '臺中市東區測試路 1 號',
      '已發佈',
      '',
      '有（90 攤）',
      '有（2 個方案）',
      '招商中',
      '公有零售市場一覽表－臺中市政府經濟發展局',
      'https://data.gov.tw/dataset/1',
      '2026-12-01',
      'k7m2q9xa',
      '24.137335',
      '120.697035',
    ]);
  });

  it('沒有的資料空白；沒有營業時段寫「（尚無）」（看得出不是漏抓）；草稿講明 App 上看不到；合法性未查證寫全名', () => {
    const p = page('overview', [OVERVIEW_MINIMAL]);
    if (p.kind !== 'overview') throw new Error('kind');
    expect(overviewCells(p.rows[0]!, TODAY)).toEqual([
      '',
      '',
      '西屯草稿市集',
      '',
      '其他',
      '合法性未查證',
      OVERVIEW_NO_SESSIONS,
      '',
      '草稿（App 上看不到）',
      '是',
      '',
      '',
      '',
      '',
      '',
      '',
      'p3n8w2zr',
      '24.100000',
      '120.500000',
    ]);
    expect(OVERVIEW_NO_SESSIONS).toBe('（尚無）');
  });

  it('只知道是哪一種市場的時段：總表寫一句話；營業時段 CSV 的「營業日」寫「營業日未提供」、時間空白（匯入讀得回來）', () => {
    const typeOnly = { ...OV_FAIR, recurrence: { kind: 'unknown' }, opens_at: null, closes_at: null, valid_from: null, valid_until: null };
    const [cells] = pageRecords(page('overview', [{ ...OVERVIEW, sessions: [typeOnly] }]), TODAY);
    expect(cells![6]).toBe('假日市集 營業日、營業時間還沒有資料');

    const row = { ...SESSION, recurrence: { kind: 'unknown' }, opens_at: null, closes_at: null, closes_next_day: false };
    const [session] = pageRecords(page('sessions', [row]), TODAY);
    expect(session!.slice(4, 7)).toEqual(['營業日未提供', '', '']);
  });

  it('暫停營業、已歇業照實寫；招商多筆寫筆數', () => {
    const rows = [
      { ...OVERVIEW, status: 'temporarily_closed', open_recruitments: 3 },
      { ...OVERVIEW, status: 'permanently_closed', open_recruitments: 0 },
    ];
    const records = pageRecords(page('overview', rows), TODAY);
    expect(records.map((r) => [r[8], r[12]])).toEqual([
      ['暫停營業', '招商中（3 筆）'],
      ['已歇業', ''],
    ]);
  });

  it('營業時段的期間：起日是今天＝已經開始（不加「起」）；迄日寫最後一天；明天開始＝還沒開始', () => {
    const p = page('overview', [
      {
        ...OVERVIEW,
        sessions: [
          { ...OV_FAIR, valid_from: TODAY, valid_until: null },
          { ...OV_FAIR, valid_from: '2026-12-05', valid_until: null },
          { ...OV_FAIR, valid_from: TODAY, valid_until: '2026-12-05' },
        ],
      },
    ]);
    if (p.kind !== 'overview') throw new Error('kind');
    const [startsToday, startsTomorrow, lastDayToday] = p.rows[0]!.sessions;
    expect(overviewSessionText(startsToday!, TODAY)).toBe('假日市集 每週六、日 10:00–18:00');
    expect(overviewSessionText(startsTomorrow!, TODAY)).toBe('假日市集 每週六、日 10:00–18:00（2026/12/05 起）');
    expect(overviewSessionText(lastDayToday!, TODAY)).toBe('假日市集 每週六、日 10:00–18:00（至 2026/12/04）');
  });

  it('只有開始或只有結束時間、不定期的營業日', () => {
    const p = page('overview', [
      {
        ...OVERVIEW,
        sessions: [
          { ...OV_MORNING, closes_at: null, valid_from: null },
          { ...OV_NIGHT, opens_at: null, valid_until: null },
          { ...OV_MORNING, recurrence: { kind: 'irregular', note: '依廟方公告' }, valid_from: null },
        ],
      },
    ]);
    if (p.kind !== 'overview') throw new Error('kind');
    expect(overviewSessionsText(p.rows[0]!.sessions, TODAY)).toBe(
      '早市 每天（週一公休） 06:00 起；夜市 每週五、六 至翌日01:00；早市 不定期（依廟方公告） 06:00–12:30',
    );
  });

  it('資料來源：標題－發布單位；標題已經有發布單位就不重複；只有其中一個就寫那一個', () => {
    expect(overviewSourceText('公有零售市場一覽表', '臺中市政府經濟發展局')).toBe('公有零售市場一覽表－臺中市政府經濟發展局');
    expect(overviewSourceText('臺北市市場處「傳統市(商)場」：中崙市場', '臺北市市場處')).toBe(
      '臺北市市場處「傳統市(商)場」：中崙市場',
    );
    expect(overviewSourceText('自治會公告', null)).toBe('自治會公告');
    expect(overviewSourceText(null, '經濟部')).toBe('經濟部');
    expect(overviewSourceText(null, null)).toBe('');
  });

  it("會被當成公式的名稱、別名、地址：檔案裡前面有 '（Excel 不會執行），讀回來和原本一樣", async () => {
    const tricky = { ...OVERVIEW, name: '=HYPERLINK("https://x.example")', aliases: ['-夜市'], address: '+886 臺中市' };
    const { state, sink } = memorySink();
    await runExport({ kind: 'overview', fetchPage: fakeServer('overview', [[tricky]]).fetchPage, sink, today: TODAY });
    expect(state.content).toContain(`"'=HYPERLINK(""https://x.example"")"`);
    expect(state.content).toContain(`,'-夜市,`);
    expect(state.content).toContain(`,'+886 臺中市,`);
    const { rows } = readCsv(state.content);
    expect(rows[0]?.slice(2, 4)).toEqual(['=HYPERLINK("https://x.example")', '-夜市']);
    expect(rows[0]?.[7]).toBe('+886 臺中市');
  });
});

describe('縣市摘要的格子', () => {
  it('件數照標題順序；類型欄照資料庫的類型順序（不是伺服器給的鍵順序）', () => {
    const p = page('counties', [COUNTY]);
    if (p.kind !== 'counties') throw new Error('kind');
    const cells = countyCells(p.rows[0]!);
    const byHeader = Object.fromEntries(EXPORT_HEADERS.counties.map((h, i) => [h, cells[i]]));
    expect(byHeader).toEqual({
      縣市: '臺中市',
      合計: '12',
      已發佈: '8',
      草稿: '2',
      暫停營業: '1',
      已歇業: '1',
      位置待確認: '3',
      '類型：公有市場': '5',
      '類型：民有市場': '2',
      '類型：夜市': '4',
      '類型：商圈': '0',
      '類型：市集場地': '0',
      '類型：宮廟': '0',
      '類型：觀光景點': '0',
      '類型：活動場地': '0',
      '類型：其他': '1',
      '夜市（類型或時段）': '5',
      有營業時段: '7',
      有攤位清單: '3',
      有攤位費: '1',
      招商中: '1',
      合法性未查證: '2',
      有場地的鄉鎮: '6',
      鄉鎮總數: '29',
    });
  });

  it('還沒有資料的縣市：每一格都是 0（不是空白），鄉鎮總數照實寫', () => {
    const [cells] = pageRecords(page('counties', [COUNTY_EMPTY]), TODAY);
    expect(cells?.[0]).toBe('連江縣');
    expect(cells?.slice(1, -1).every((c) => c === '0')).toBe(true);
    expect(cells?.at(-1)).toBe('4');
  });
});

describe('縣市摘要：整個檔案', () => {
  it('22 個縣市一頁讀完；讀回來的每一格和寫出去的一樣', async () => {
    const rows = Array.from({ length: 22 }, (_, i) => ({ ...COUNTY_EMPTY, county_code: `c${i}`, county_name: `縣市${i}` }));
    rows[8] = COUNTY;
    const { state, sink } = memorySink();
    const result = await runExport({ kind: 'counties', fetchPage: fakeServer('counties', [rows]).fetchPage, sink, today: TODAY });
    expect(result).toEqual({ kind: 'counties', count: 22, lines: 22 });
    const csv = readCsv(state.content);
    expect(csv.header).toEqual([...EXPORT_HEADERS.counties]);
    expect(csv.rows).toEqual(pageRecords(page('counties', rows), TODAY));
    expect(csv.rows[8]?.[0]).toBe('臺中市');
  });
});

describe('場地的格子', () => {
  it('類型、合法性寫中文；座標到小數 6 位；別名用頓號分開；後面是代碼、行政區、狀態、可信度、來源', () => {
    const [cells] = pageRecords(page('venues', [VENUE]), TODAY);
    expect(cells).toEqual([
      '東區測試市場',
      '公有市場',
      '公有市場',
      '臺中市東區測試路 1 號',
      '臺中市政府經濟發展局',
      '04-2222-3333 轉 123',
      '120.697035',
      '24.137335',
      '東區市場、測試市場',
      'https://www.taichung.gov.tw/market',
      'https://www.facebook.com/market',
      'k7m2q9xa',
      '臺中市',
      '東區',
      '已發佈',
      '官方確認',
      '2026-12-01',
      '公有零售市場一覽表',
      'https://data.gov.tw/dataset/1',
    ]);
  });

  it('合法性未查證寫「未查證」（不留空白）；沒有的資料空白；座標補到 6 位（匯入時不會被當成不精確）', () => {
    const p = page('venues', [VENUE_MINIMAL]);
    if (p.kind !== 'venues') throw new Error('kind');
    expect(venueCells(p.rows[0]!)).toEqual([
      '西屯草稿市集',
      '其他',
      '未查證',
      '',
      '',
      '',
      '120.500000',
      '24.100000',
      '',
      '',
      '',
      'p3n8w2zr',
      '',
      '',
      '草稿',
      '待驗證',
      '',
      '',
      '',
    ]);
  });

  it('可信度的四種寫法', () => {
    const levels = ['official_confirmed', 'staff_verified', 'community_reported', 'unverified'];
    const cells = pageRecords(
      page('venues', levels.map((l) => ({ ...VENUE, verification_level: l }))),
      TODAY,
    ).map((r) => r[15]);
    expect(cells).toEqual(['官方確認', '本站確認', '使用者回報', '待驗證']);
  });
});

describe('營業時段的格子', () => {
  it('營業日和場地頁同樣的寫法；適用迄日是最後一天（伺服器給的上界不含）；已結束', () => {
    const p = page('sessions', [SESSION]);
    if (p.kind !== 'sessions') throw new Error('kind');
    expect(sessionCells(p.rows[0]!, TODAY)).toEqual([
      'k7m2q9xa',
      '東區測試市場',
      '東區',
      '夜市',
      '每週五、六',
      '17:00',
      '01:00',
      '颱風天休市',
      '2026-01-01',
      '2026-11-30',
      '已結束',
      '本站確認',
      '2026-11-30',
      '自治會公告',
      '',
    ]);
  });

  it('其他營業日：每天（公休）、農曆、不定期；沒有時間、沒有期間＝現行', () => {
    const rows = [
      { ...SESSION, recurrence: { kind: 'daily', except_byday: [1] }, valid_from: null, valid_until: null },
      { ...SESSION, recurrence: { kind: 'lunar_monthly', days: [1, 15] }, valid_from: null, valid_until: null },
      {
        ...SESSION,
        session_type: 'temple_fair',
        recurrence: { kind: 'irregular', note: '依廟方公告' },
        opens_at: null,
        closes_at: null,
        valid_from: null,
        valid_until: null,
      },
    ];
    const records = pageRecords(page('sessions', rows), TODAY);
    expect(records.map((r) => r[4])).toEqual(['每天（週一公休）', '農曆每月初一、十五', '不定期（依廟方公告）']);
    expect(records[2]?.slice(3, 7)).toEqual(['廟會', '不定期（依廟方公告）', '', '']);
    expect(records.map((r) => [r[8], r[9], r[10]])).toEqual([
      ['', '', '現行'],
      ['', '', '現行'],
      ['', '', '現行'],
    ]);
  });

  it('現行、已結束、還沒開始的分界（起日含、迄日不含）', () => {
    expect(periodState(null, null, TODAY)).toBe('current');
    expect(periodState(TODAY, null, TODAY)).toBe('current');
    expect(periodState('2026-12-05', null, TODAY)).toBe('upcoming');
    expect(periodState(null, '2026-12-05', TODAY)).toBe('current');
    expect(periodState(null, TODAY, TODAY)).toBe('ended');
    expect(periodState('2026-12-05', '2027-01-01', TODAY)).toBe('upcoming');
  });
});

describe('攤位費的格子', () => {
  it('一個費用項目一列，方案的欄位每一列都重複；金額寫元、百分比寫營業額；只有押金寫退還', () => {
    const p = page('fees', [FEE]);
    if (p.kind !== 'fees') throw new Error('kind');
    const head = ['k7m2q9xa', '東區測試市場', '東區', '固定攤', '食品攤'];
    const tail = [
      '2.5',
      '3',
      '含走道',
      '有',
      '',
      '不可用明火',
      '',
      '2026-01-01',
      '',
      '現行',
      '官方確認',
      '2026-12-01',
      '市場管理自治條例',
      'https://law.taichung.gov.tw/1',
    ];
    expect(feePlanRecords(p.rows[0]!, TODAY)).toEqual([
      [...head, '攤位租金', '2500', '3000', '元／每月', '', '', ...tail],
      [...head, '押金／保證金', '5000', '', '元／一次性', '可退還', '退租時退還', ...tail],
      [...head, '營業額抽成', '5', '8.5', '%（營業額）', '', '', ...tail],
    ]);
  });

  it('沒有費用項目的方案也有一列；有電／有水：有、沒有、空白（不知道）；押金不退還；百分比有週期', () => {
    const rows = [
      { ...FEE, components: [], power_available: false, water_available: true, valid_until: '2026-12-05' },
      {
        ...FEE,
        plan_label: '臨時攤',
        power_available: null,
        components: [
          { ...FEE.components[1], refundable: false },
          { ...FEE.components[2], unit: 'per_month' },
        ],
      },
    ];
    const records = pageRecords(page('fees', rows), TODAY);
    expect(records).toHaveLength(3);
    expect(records[0]?.slice(5, 11)).toEqual(['', '', '', '', '', '']);
    expect(records[0]?.slice(14, 16)).toEqual(['沒有', '有']);
    expect(records[0]?.slice(18, 21)).toEqual(['2026-01-01', '2026-12-04', '現行']);
    expect(records[1]?.slice(5, 11)).toEqual(['押金／保證金', '5000', '', '元／一次性', '不退還', '退租時退還']);
    expect(records[1]?.slice(14, 16)).toEqual(['', '']);
    expect(records[2]?.slice(5, 9)).toEqual(['營業額抽成', '5', '8.5', '%（營業額，每月）']);
  });
});

describe('場地：匯出後不改任何值再匯入，結果相同（round trip）', () => {
  const rows = [VENUE, VENUE_MINIMAL, VENUE_TRICKY, VENUE_QUOTE_FIRST];

  /** 匯入會送出的內容（空白的欄位不送鍵） */
  function expectedImportRaw(v: (typeof rows)[number]) {
    const raw: Record<string, unknown> = { name: v.name, venue_kind: v.venue_kind, legal_basis: v.legal_basis };
    if (v.address) raw.address = v.address;
    if (v.manager_org) raw.manager_org = v.manager_org;
    if (v.contact_phone) raw.contact_phone = v.contact_phone;
    if (v.aliases.length > 0) raw.aliases = v.aliases;
    if (v.website_url) raw.website_url = v.website_url;
    if (v.social_url) raw.social_url = v.social_url;
    raw.lng = v.lng;
    raw.lat = v.lat;
    return raw;
  }

  it('分兩頁匯出 → 檔案（含 BOM）→「CSV 匯入」讀場地檔：每一列送出的內容和原本一樣，額外的欄位列為不會匯入', async () => {
    const { state, sink } = memorySink();
    const server = fakeServer('venues', [rows.slice(0, 2), rows.slice(2)]);
    const result = await runExport({ kind: 'venues', fetchPage: server.fetchPage, sink, today: TODAY });
    expect(result).toEqual({ kind: 'venues', count: 4, lines: 4 });

    const decoded = decodeCsvBytes(new TextEncoder().encode(state.content));
    if (!decoded.ok) throw new Error(decoded.message);
    const planned = prepareVenueImport(decoded.text);
    if (!planned.ok) throw new Error(planned.message);
    expect(planned.plan.issues).toEqual([]);
    expect(planned.plan.rows.map((r) => r.raw)).toEqual(rows.map(expectedImportRaw));
    expect(planned.plan.rows.map((r) => r.row_no)).toEqual([2, 3, 4, 5]);
    expect(planned.plan.coarseRows).toBe(0);
    expect(planned.plan.ignoredColumns).toEqual(EXPORT_HEADERS.venues.slice(11));
  });

  it("會被當成公式的格子前面有 '（用 Excel 打開不會執行），匯入時拿掉", async () => {
    const { state, sink } = memorySink();
    await runExport({ kind: 'venues', fetchPage: fakeServer('venues', [[VENUE_TRICKY, VENUE_QUOTE_FIRST]]).fetchPage, sink, today: TODAY });
    const [, tricky, quoteFirst] = state.content.split('\r\n');
    expect(csvCell('=HYPERLINK("https://x.example","點我")')).toBe('"\'=HYPERLINK(""https://x.example"",""點我"")"');
    expect(tricky?.startsWith('"\'=HYPERLINK(""https://x.example"",""點我"")",夜市,合法夜市,')).toBe(true);
    expect(tricky).toContain(',"\'+886 臺中市, ""北區""",\'@夜市自治會,04-2222-3333 轉 123,120.697035,24.137335,');
    expect(tricky).toContain(",'-夜市、=1、'+2,");
    // 本來就以 ' 開頭、後面接著公式字元：多加一個 '，還原後仍是原本的 '=…
    expect(quoteFirst?.startsWith("''=不是公式,")).toBe(true);
  });
});

describe('營業時段、攤位費：CSV 不失真（App 還不能匯入這兩種，先驗證每一格寫出去再讀回來一樣）', () => {
  const sessions = [
    SESSION,
    { ...SESSION, note: '第一行\n第二行, 有逗號 "有引號"', opens_at: null },
    { ...SESSION, note: '=1+1', venue_name: '-負號開頭市場' },
    { ...SESSION, note: '@所有人', recurrence: { kind: 'irregular', note: '+看公告' } },
  ];
  const fees = [
    FEE,
    { ...FEE, plan_label: '+加價攤', restrictions: '=不能=公式', note: '多行\r\n備註', components: [] },
  ];

  it.each([
    ['sessions', sessions] as const,
    ['fees', fees] as const,
  ])('%s：讀回來的每一格和寫出去的一樣', async (kind, rows) => {
    const { state, sink } = memorySink();
    await runExport({ kind, fetchPage: fakeServer(kind, [rows.slice(0, 1), rows.slice(1)]).fetchPage, sink, today: TODAY });
    const decoded = decodeCsvBytes(new TextEncoder().encode(state.content));
    if (!decoded.ok) throw new Error(decoded.message);
    const parsed = parseCsv(decoded.text, 1000);
    if (!parsed.ok) throw new Error(parsed.problem);
    expect(parsed.header).toEqual(EXPORT_HEADERS[kind]);
    expect(parsed.rows.map((r) => r.cells)).toEqual(pageRecords(page(kind, rows), TODAY));
  });
});

describe('runExport（分頁迴圈）', () => {
  it('從第一頁讀到 next 是 null；標題只寫一次；每一頁接在後面；進度照頁更新', async () => {
    const { state, sink } = memorySink();
    const server = fakeServer('sessions', [[SESSION, SESSION], [SESSION], [SESSION]]);
    const progress = jest.fn();
    const result = await runExport({ kind: 'sessions', fetchPage: server.fetchPage, sink, today: TODAY, onProgress: progress });
    expect(server.seen).toEqual([null, 'p1', 'p2']);
    expect(state.calls).toEqual(['begin', 'append', 'append', 'append']);
    expect(result).toEqual({ kind: 'sessions', count: 4, lines: 4 });
    expect(progress.mock.calls.map(([p]) => p)).toEqual([
      { kind: 'sessions', done: 2, total: 4, lines: 2 },
      { kind: 'sessions', done: 3, total: 4, lines: 3 },
      { kind: 'sessions', done: 4, total: 4, lines: 4 },
    ]);
    expect(state.content.startsWith('﻿' + EXPORT_HEADERS.sessions.join(',') + '\r\n')).toBe(true);
  });

  it('總表分兩頁：標題一次、每個場地一列，讀回來的每一格和寫出去的一樣', async () => {
    const server = fakeServer('overview', [[OVERVIEW], [OVERVIEW_MINIMAL]]);
    const { state, sink } = memorySink();
    const result = await runExport({ kind: 'overview', fetchPage: server.fetchPage, sink, today: TODAY });
    expect(result).toEqual({ kind: 'overview', count: 2, lines: 2 });
    expect(server.seen).toEqual([null, 'p1']);
    const { header, rows } = readCsv(state.content);
    expect(header).toEqual([...EXPORT_HEADERS.overview]);
    expect(rows).toEqual(pageRecords(page('overview', [OVERVIEW, OVERVIEW_MINIMAL]), TODAY));
    expect(rows[0]?.[6]).toContain('夜市 每週五、六 17:00–翌日01:00（至 2026/12/31）');
    expect(rows[1]?.[6]).toBe('（尚無）');
  });

  it('攤位費：數方案，也數列（一個費用項目一列）', async () => {
    const { sink } = memorySink();
    const result = await runExport({
      kind: 'fees',
      fetchPage: fakeServer('fees', [[FEE, { ...FEE, components: [] }]]).fetchPage,
      sink,
      today: TODAY,
    });
    expect(result).toEqual({ kind: 'fees', count: 2, lines: 4 });
  });

  it('沒有資料：只有標題列，count 0', async () => {
    const { state, sink } = memorySink();
    const result = await runExport({ kind: 'venues', fetchPage: fakeServer('venues', [[]]).fetchPage, sink, today: TODAY });
    expect(result).toEqual({ kind: 'venues', count: 0, lines: 0 });
    expect(state.calls).toEqual(['begin']);
    expect(state.content).toBe('﻿' + EXPORT_HEADERS.venues.join(',') + '\r\n');
  });

  it('匯出途中有人新增：進度的全部筆數不會比已讀的少', async () => {
    const progress = jest.fn();
    await runExport({
      kind: 'venues',
      fetchPage: fakeServer('venues', [[VENUE], [VENUE, VENUE]], 1).fetchPage,
      sink: memorySink().sink,
      today: TODAY,
      onProgress: progress,
    });
    expect(progress.mock.calls.map(([p]) => p)).toEqual([
      { kind: 'venues', done: 1, total: 1, lines: 1 },
      { kind: 'venues', done: 3, total: 3, lines: 3 },
    ]);
  });

  it('網路錯誤：同一頁重試（等 1、2 秒），成功就接著讀', async () => {
    const server = fakeServer('venues', [[VENUE], [VENUE]]);
    let failures = 2;
    const sleeps: number[] = [];
    const result = await runExport({
      kind: 'venues',
      fetchPage: async (after, signal) => {
        if (after === 'p1' && failures > 0) {
          failures -= 1;
          throw NETWORK();
        }
        return server.fetchPage(after, signal);
      },
      sink: memorySink().sink,
      today: TODAY,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    expect(result.count).toBe(2);
    expect(sleeps).toEqual([1000, 2000]);
    expect(server.seen).toEqual([null, 'p1']);
  });

  it('一直連不上：同一頁試 4 次就停，說明再匯出一次', async () => {
    const fetchPage = jest.fn(async () => {
      throw NETWORK();
    });
    const e = await caught(runExport({ kind: 'venues', fetchPage, sink: memorySink().sink, today: TODAY, sleep: noSleep }));
    expect(fetchPage).toHaveBeenCalledTimes(4);
    expect(exportErrorInfo(e)).toEqual({ message: ADMIN_ERROR_MESSAGES.networkExport, signOut: false });
  });

  it('沒有管理權限（PT403）：不重試，要求重新登入', async () => {
    const fetchPage = jest.fn(async () => {
      throw new AdminApiError('匯出場地失敗（PT403）', 403, 'PT403', '需要管理員權限（並完成兩步驟驗證）');
    });
    const e = await caught(runExport({ kind: 'venues', fetchPage, sink: memorySink().sink, today: TODAY, sleep: noSleep }));
    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(exportErrorInfo(e)).toEqual({ message: ADMIN_ERROR_MESSAGES.forbidden, signOut: true });
  });

  it('還沒開始就停止：不讀、不寫檔', async () => {
    const ctl = new AbortController();
    ctl.abort();
    const { state, sink } = memorySink();
    const server = fakeServer('venues', [[VENUE]]);
    expect(await caught(runExport({ kind: 'venues', fetchPage: server.fetchPage, sink, today: TODAY, signal: ctl.signal }))).toBeInstanceOf(
      QueueAbortError,
    );
    expect(server.seen).toEqual([]);
    expect(state.calls).toEqual([]);
  });

  it('讀完第一頁後停止：不再讀下一頁、不再寫檔', async () => {
    const ctl = new AbortController();
    const { state, sink } = memorySink();
    const server = fakeServer('venues', [[VENUE], [VENUE]]);
    const e = await caught(
      runExport({ kind: 'venues', fetchPage: server.fetchPage, sink, today: TODAY, signal: ctl.signal, onProgress: () => ctl.abort() }),
    );
    expect(e).toBeInstanceOf(QueueAbortError);
    expect(exportErrorInfo(e).message).toBe('');
    expect(server.seen).toEqual([null]);
    expect(state.calls).toEqual(['begin', 'append']);
  });

  it('重試等待中停止：不再重試，也不顯示網路錯誤', async () => {
    const ctl = new AbortController();
    const calls: (string | null)[] = [];
    const e = await caught(
      runExport({
        kind: 'venues',
        // 不理會停止訊號、一直回網路錯誤：停止還是要生效
        fetchPage: async (after) => {
          calls.push(after);
          throw NETWORK();
        },
        sink: memorySink().sink,
        today: TODAY,
        signal: ctl.signal,
        sleep: async () => ctl.abort(),
      }),
    );
    expect(e).toBeInstanceOf(QueueAbortError);
    expect(calls).toEqual([null]);
  });

  it('請求進行中停止、請求接著以網路錯誤結束：當成停止（不顯示網路錯誤、不重試）', async () => {
    const ctl = new AbortController();
    const fetchPage = jest.fn(async () => {
      ctl.abort();
      throw NETWORK();
    });
    const sleep = jest.fn(noSleep);
    const e = await caught(
      runExport({ kind: 'venues', fetchPage, sink: memorySink().sink, today: TODAY, signal: ctl.signal, sleep }),
    );
    expect(e).toBeInstanceOf(QueueAbortError);
    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('請求進行中停止、請求還是成功回來：這一頁不寫進檔案', async () => {
    const ctl = new AbortController();
    const { state, sink } = memorySink();
    const progress = jest.fn();
    const e = await caught(
      runExport({
        kind: 'venues',
        fetchPage: async () => {
          ctl.abort();
          return page('venues', [VENUE]);
        },
        sink,
        today: TODAY,
        signal: ctl.signal,
        onProgress: progress,
      }),
    );
    expect(e).toBeInstanceOf(QueueAbortError);
    expect(state.calls).toEqual(['begin']);
    expect(progress).not.toHaveBeenCalled();
  });

  it('伺服器一直給同一個 next、或有 next 卻沒有資料 → 停下來（不無限迴圈）', async () => {
    const same = jest.fn(async (after: string | null) => page('venues', [VENUE], after ?? 'a'));
    const e1 = await caught(runExport({ kind: 'venues', fetchPage: same, sink: memorySink().sink, today: TODAY }));
    expect(e1).toBeInstanceOf(ExportProblem);
    expect((e1 as ExportProblem).reason).toBe('stuck');
    expect(same).toHaveBeenCalledTimes(2);

    const empty = jest.fn(async () => page('venues', [], 'p9', 5));
    const e2 = await caught(runExport({ kind: 'venues', fetchPage: empty, sink: memorySink().sink, today: TODAY }));
    expect((e2 as ExportProblem).reason).toBe('stuck');
    expect(empty).toHaveBeenCalledTimes(1);
    expect(exportErrorInfo(e2)).toEqual({ message: EXPORT_PROBLEM_MESSAGES.stuck, signOut: false });
  });

  it('超過頁數上限 → 停下來', async () => {
    let n = 0;
    const endless = jest.fn(async () => {
      n += 1;
      return page('venues', [VENUE], `p${n}`, 1_000_000);
    });
    const e = await caught(runExport({ kind: 'venues', fetchPage: endless, sink: memorySink().sink, today: TODAY, maxPages: 3 }));
    expect((e as ExportProblem).reason).toBe('tooManyPages');
    expect(endless).toHaveBeenCalledTimes(3);
  });

  it('伺服器回的是別種資料 → 格式不對', async () => {
    const wrong = async () => page('sessions', [SESSION]);
    const e = await caught(runExport({ kind: 'venues', fetchPage: wrong, sink: memorySink().sink, today: TODAY }));
    expect(e).toBeInstanceOf(ExportFormatError);
    expect(exportErrorInfo(e)).toEqual({ message: EXPORT_FORMAT_MESSAGE, signOut: false });
  });

  it('寫檔失敗 → 停下來，說明手機空間', async () => {
    const sink: ExportSink = {
      begin: async () => {},
      append: async () => {
        throw new ExportProblem('writeFailed');
      },
    };
    const e = await caught(runExport({ kind: 'venues', fetchPage: fakeServer('venues', [[VENUE]]).fetchPage, sink, today: TODAY }));
    expect(exportErrorInfo(e).message).toBe(EXPORT_PROBLEM_MESSAGES.writeFailed);
  });
});

describe('檔名與畫面文字', () => {
  it('檔名有日期（英文開頭）', () => {
    expect(exportFileName('venues', TODAY)).toBe('venues-2026-12-04.csv');
    expect(exportFileName('sessions', TODAY)).toBe('sessions-2026-12-04.csv');
    expect(exportFileName('fees', TODAY)).toBe('fees-2026-12-04.csv');
    expect(exportFileName('overview', TODAY)).toBe('all-venues-2026-12-04.csv');
    expect(exportFileName('counties', TODAY)).toBe('county-summary-2026-12-04.csv');
  });

  it('畫面上的順序：五種各一次，比對用的兩種在最前面', () => {
    expect([...EXPORT_KIND_ORDER].sort()).toEqual(Object.keys(EXPORT_KINDS).sort());
    expect(new Set(EXPORT_KIND_ORDER).size).toBe(EXPORT_KIND_ORDER.length);
    expect(EXPORT_KIND_ORDER.slice(0, 2)).toEqual(['overview', 'counties']);
  });

  it('進度與結果', () => {
    expect(exportProgressText('venues', null)).toBe('正在讀取場地…');
    expect(exportProgressText('venues', { kind: 'venues', done: 1200, total: 4500, lines: 1200 })).toBe('已讀 1,200／4,500 個場地');
    expect(exportResultText({ kind: 'venues', count: 120, lines: 120 })).toBe('匯出 120 個場地。');
    expect(exportResultText({ kind: 'fees', count: 35, lines: 80 })).toBe('匯出 35 個方案、共 80 列（一個費用項目一列）。');
    expect(exportResultText({ kind: 'sessions', count: 0, lines: 0 })).toBe('沒有可以匯出的營業時段（示意資料不匯出）。');
    expect(exportProgressText('overview', null)).toBe('正在讀取全部場地總表…');
    expect(exportProgressText('counties', { kind: 'counties', done: 22, total: 22, lines: 22 })).toBe('已讀 22／22 個縣市');
    expect(exportResultText({ kind: 'overview', count: 822, lines: 822 })).toBe('匯出 822 個場地。');
    expect(exportResultText({ kind: 'counties', count: 22, lines: 22 })).toBe('匯出 22 個縣市。');
  });

  it('每頁筆數不超過伺服器上限 500', () => {
    for (const meta of Object.values(EXPORT_KINDS)) {
      expect(meta.pageSize).toBeGreaterThanOrEqual(1);
      expect(meta.pageSize).toBeLessThanOrEqual(500);
    }
  });
});
