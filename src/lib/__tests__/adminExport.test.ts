/**
 * CSV 匯出（純函式＋分頁迴圈）：回傳格式檢查、每一種檔案的格子、場地「匯出後不改任何值再匯入，結果相同」、
 * 營業時段與攤位費的 CSV 不失真、防公式注入的 ' 匯入時還原、分頁與重試、停止、伺服器出錯時不無限迴圈。
 */
import { describe, expect, it, jest } from '@jest/globals';

import { ADMIN_ERROR_MESSAGES, AdminApiError } from '@/lib/adminError';
import {
  EXPORT_FORMAT_MESSAGE,
  EXPORT_HEADERS,
  EXPORT_KINDS,
  EXPORT_PROBLEM_MESSAGES,
  ExportFormatError,
  ExportProblem,
  exportErrorInfo,
  exportFileName,
  exportProgressText,
  exportResultText,
  feePlanRecords,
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
  ];
  it.each(bad)('%s → ExportFormatError（整個匯出停下來，不輸出缺欄位的檔案）', (_name, kind, raw) => {
    expect(() => parseExportPage(kind, raw)).toThrow(ExportFormatError);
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
  });

  it('進度與結果', () => {
    expect(exportProgressText('venues', null)).toBe('正在讀取場地…');
    expect(exportProgressText('venues', { kind: 'venues', done: 1200, total: 4500, lines: 1200 })).toBe('已讀 1,200／4,500 個場地');
    expect(exportResultText({ kind: 'venues', count: 120, lines: 120 })).toBe('匯出 120 個場地。');
    expect(exportResultText({ kind: 'fees', count: 35, lines: 80 })).toBe('匯出 35 個方案、共 80 列（一個費用項目一列）。');
    expect(exportResultText({ kind: 'sessions', count: 0, lines: 0 })).toBe('沒有可以匯出的營業時段（示意資料不匯出）。');
  });

  it('每頁筆數不超過伺服器上限 500', () => {
    for (const meta of Object.values(EXPORT_KINDS)) {
      expect(meta.pageSize).toBeGreaterThanOrEqual(1);
      expect(meta.pageSize).toBeLessThanOrEqual(500);
    }
  });
});
