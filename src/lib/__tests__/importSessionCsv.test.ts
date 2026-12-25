/**
 * CSV 匯入營業時段：欄位對應、逐列檢查（場地、時段、營業日、時間、備註、適用期間）、送出內容、
 * 匯出檔原樣匯入（ROADMAP「匯出 → 改 → 匯入」）、預覽與摘要。
 * 送出內容要符合伺服器 admin_apply_import_batch 收的鍵（supabase/tests/99_admin_import_sessions_fees.sql）。
 */
import { describe, expect, it } from '@jest/globals';

import { EXPORT_HEADERS, sessionCells, type ExportSession } from '@/lib/adminExport';
import { parseCsv, toCsvText, type CsvRecord } from '@/lib/csvParse';
import { IMPORT_PREVIEW_ROWS, PERIOD_COLUMNS, headerKey } from '@/lib/importCsvShared';
import {
  SESSION_IMPORT_COLUMNS,
  SESSION_IMPORT_HEADER_TSV,
  SESSION_IMPORT_TEMPLATE_CSV,
  SESSION_IMPORT_TEMPLATE_HEADER,
  checkSessionRow,
  mapSessionHeader,
  parseImportTime,
  parseSessionType,
  planSessionImport,
  prepareSessionImport,
  sessionPlanSummary,
  type SessionHeaderMap,
  type SessionImportField,
  type SessionImportRow,
} from '@/lib/importSessionCsv';

const TODAY = '2026-12-04';
const TEMPLATE = SESSION_IMPORT_TEMPLATE_HEADER.split(',');
const FIELDS = SESSION_IMPORT_COLUMNS.map((c) => c.field);
type Values = Partial<Record<SessionImportField, string>>;

function templateMap(): SessionHeaderMap {
  const r = mapSessionHeader(TEMPLATE);
  if (!r.ok) throw new Error(r.message);
  return r.map;
}

function rec(values: Values, rowNo = 2): CsvRecord {
  return { rowNo, cells: FIELDS.map((f) => values[f] ?? '') };
}

const BASE: Values = { venueCode: 'k7m2p9qa', venueName: '逢甲夜市', sessionType: '夜市', recurrence: '每天' };

function check(values: Values) {
  return checkSessionRow(rec({ ...BASE, ...values }), templateMap(), TODAY);
}

function errorsOf(values: Values): string[] {
  const r = check(values);
  return r.ok ? [] : r.errors;
}

function rawOf(values: Values): SessionImportRow['raw'] {
  const r = check(values);
  if (!r.ok) throw new Error(r.errors.join('；'));
  return r.payload.raw;
}

describe('範本與欄位名稱', () => {
  it('範本＝CSV 匯出檔的前 8 欄（欄名一樣，匯出檔可以直接匯入）', () => {
    expect(SESSION_IMPORT_TEMPLATE_HEADER).toBe('場地代碼,場地名稱,行政區,時段,營業日,開始時間,結束時間,備註');
    expect(TEMPLATE).toEqual(EXPORT_HEADERS.sessions.slice(0, 8));
    expect(SESSION_IMPORT_TEMPLATE_CSV).toBe(`${SESSION_IMPORT_TEMPLATE_HEADER}\r\n`);
    expect(parseCsv(SESSION_IMPORT_TEMPLATE_CSV, 10)).toEqual({ ok: false, problem: 'noData' });
    expect(SESSION_IMPORT_HEADER_TSV.split('\t')).toEqual(TEMPLATE);
  });

  it('每種寫法只對應一個欄位（含只用來擋的適用期間欄）', () => {
    const seen = new Map<string, string>();
    for (const c of [...SESSION_IMPORT_COLUMNS, ...PERIOD_COLUMNS]) {
      for (const a of [c.label, ...c.aliases]) {
        const k = headerKey(a);
        expect(k).not.toBe('');
        expect(seen.has(k) ? `「${a}」同時是 ${seen.get(k)} 與 ${c.field}` : null).toBeNull();
        seen.set(k, c.field);
      }
    }
  });

  it('每個欄位的名稱與其他寫法都認得', () => {
    for (const c of SESSION_IMPORT_COLUMNS) {
      for (const a of [c.label, ...c.aliases]) {
        const base = ['場地代碼', '時段', '營業日'].filter((h) => headerKey(h) !== headerKey(c.label));
        const header = [...base, a];
        const r = mapSessionHeader(header);
        expect({ a, at: r.ok ? r.map.index[c.field] : r.message }).toEqual({ a, at: header.length - 1 });
      }
    }
  });

  it('範本：8 欄都對到；匯出檔：適用期間 3 欄拿來擋、最後 4 欄不匯入', () => {
    const map = templateMap();
    expect(map.index).toEqual(Object.fromEntries(FIELDS.map((f, i) => [f, i])));
    expect(map.ignored).toEqual([]);
    const exported = mapSessionHeader([...EXPORT_HEADERS.sessions]);
    expect(exported.ok && exported.map.index).toMatchObject({ validFrom: 8, validUntil: 9, periodState: 10 });
    expect(exported.ok && exported.map.ignored).toEqual(['可信度', '最後確認', '資料來源', '來源網址']);
  });

  it('缺欄位 → 說要補哪一欄（附範本的標題列）', () => {
    const msg = (h: string[]) => {
      const r = mapSessionHeader(h);
      return r.ok ? null : r.message;
    };
    expect(msg(['時段', '營業日'])).toBe(
      `找不到「場地代碼」或「場地名稱」欄（至少要有一欄，才知道是哪個場地的時段）。第 1 列要是欄位名稱，例：${SESSION_IMPORT_TEMPLATE_HEADER}`,
    );
    expect(msg(['場地名稱', '營業日'])).toMatch(/^找不到「時段」欄（早市、黃昏市場、夜市、假日市集、廟會、日間市場、其他）。/);
    expect(msg(['場地代碼', '時段'])).toMatch(/^找不到「營業日」欄。/);
    expect(msg(['名稱', '時段', '營業日'])).toBeNull(); // 「名稱」＝場地名稱
    // 場地的匯入檔（名稱、類型、經緯度）：說缺「時段」
    expect(msg(['名稱', '類型', '地址', '經度', '緯度'])).toMatch(/^找不到「時段」欄/);
  });
});

describe('parseSessionType', () => {
  it('中文名稱、資料庫代號、常見別稱；全形空白、大小寫不影響', () => {
    expect(parseSessionType('夜市')).toBe('night_market');
    expect(parseSessionType(' 黃昏市場 ')).toBe('evening_market');
    expect(parseSessionType('黃昏　市場')).toBe('evening_market');
    expect(parseSessionType('黃昏市')).toBe('evening_market');
    expect(parseSessionType('觀光夜市')).toBe('night_market');
    expect(parseSessionType('假日市場')).toBe('weekend_fair');
    expect(parseSessionType('Morning_Market')).toBe('morning_market');
    expect(parseSessionType('廟會')).toBe('temple_fair');
    expect(parseSessionType('日間市場')).toBe('daytime_market');
    expect(parseSessionType('其他')).toBe('other');
    expect(parseSessionType('市集')).toBeNull();
    expect(parseSessionType('')).toBeNull();
  });
});

describe('parseImportTime', () => {
  it.each<[string, string | null, boolean]>([
    ['', null, false],
    ['  ', null, false],
    ['17:30', '17:30', false],
    ['１７：３０', '17:30', false],
    ['1730', '17:30', false],
    ['6', '06:00', false],
    ['17.30', '17:30', false],
    ['24:00', '00:00', false],
    ['17:30:00', '17:30', false],
    ['下午 05:30:00', '17:30', false],
    ['上午 06:00:00', '06:00', false],
    ['上午12:30', '00:30', false],
    ['下午12:30', '12:30', false],
    ['中午12點', '12:00', false],
    ['晚上12點', '00:00', false],
    ['晚上11點', '23:00', false],
    ['凌晨1點', '01:00', false],
    ['半夜12點', '00:00', false],
    ['5:30 PM', '17:30', false],
    ['5:30pm', '17:30', false],
    ['PM 5:30', '17:30', false],
    ['12:00 AM', '00:00', false],
    ['5點', '05:00', false],
    ['5點半', '05:30', false],
    ['17點30分', '17:30', false],
    ['17時', '17:00', false],
    ['翌日01:00', '01:00', true],
    ['隔天 1點', '01:00', true],
    ['次日02:30', '02:30', true],
  ])('%s', (raw, value, nextDay) => {
    expect(parseImportTime(raw)).toEqual({ ok: true, value, nextDay });
  });

  it.each(['abc', '25:00', '17:60', '17:30:15', '下午13:00', '下午', 'pm', '17:3', '1:2:3', '翌日'])('看不懂：%s', (raw) => {
    expect(parseImportTime(raw)).toEqual({ ok: false });
  });
});

describe('checkSessionRow：送出內容', () => {
  it('基本：場地代碼＋名稱、類型、營業日（空白的時間、備註不送）', () => {
    const r = check({});
    expect(r).toEqual({
      ok: true,
      rowNo: 2,
      name: '逢甲夜市（夜市）',
      payload: {
        row_no: 2,
        raw: { venue_short_id: 'k7m2p9qa', venue_name: '逢甲夜市', session_type: 'night_market', recurrence: { kind: 'daily' } },
      },
      detail: '夜市・每天・時間未提供',
    });
  });

  it('只有名稱＋行政區；uuid 代碼送 venue_id（小寫）', () => {
    expect(rawOf({ venueCode: '', district: '西屯區' })).toEqual({
      venue_name: '逢甲夜市',
      district_name: '西屯區',
      session_type: 'night_market',
      recurrence: { kind: 'daily' },
    });
    expect(rawOf({ venueCode: '8A6E0F6C-0000-4000-8000-000000000011', venueName: '' })).toEqual({
      venue_id: '8a6e0f6c-0000-4000-8000-000000000011',
      session_type: 'night_market',
      recurrence: { kind: 'daily' },
    });
  });

  it('時間、跨午夜、備註（前後空白去掉，換行可以）', () => {
    const r = check({ opensAt: '下午 05:00:00', closesAt: '01:00', note: '  颱風天不擺\n過年休三天  ' });
    expect(r.ok && r.payload.raw).toEqual({
      venue_short_id: 'k7m2p9qa',
      venue_name: '逢甲夜市',
      session_type: 'night_market',
      recurrence: { kind: 'daily' },
      opens_at: '17:00',
      closes_at: '01:00',
      note: '颱風天不擺\n過年休三天',
    });
    expect(r.ok && r.detail).toBe('夜市・每天・17:00–翌日01:00');
    expect(rawOf({ opensAt: '17:00', closesAt: '翌日01:00' })).toMatchObject({ opens_at: '17:00', closes_at: '01:00' });
    expect(rawOf({ opensAt: '', closesAt: '12:00' })).toMatchObject({ closes_at: '12:00' });
    expect(rawOf({ opensAt: '', closesAt: '12:00' })).not.toHaveProperty('opens_at');
  });

  it('營業日：每週、公休、農曆、不定期都送整理過的寫法', () => {
    expect(rawOf({ recurrence: '週日、週六' }).recurrence).toEqual({ kind: 'weekly', byday: [6, 7] });
    expect(rawOf({ recurrence: '每天（週一公休）' }).recurrence).toEqual({ kind: 'daily', except_byday: [1] });
    expect(rawOf({ recurrence: '農曆每月初一、十五' }).recurrence).toEqual({ kind: 'lunar_monthly', days: [1, 15] });
    expect(rawOf({ recurrence: '不定期（依廟方公告）' }).recurrence).toEqual({ kind: 'irregular', note: '依廟方公告' });
    const r = check({ recurrence: '每天（週一公休）', opensAt: '06:00', closesAt: '12:00', sessionType: '早市' });
    expect(r.ok && r.detail).toBe('早市・每天（週一公休）・06:00–12:00');
  });

  it('只知道是哪一種市場：營業日寫「未提供」、時間空白，預覽和場地頁同一句；空白的營業日照舊擋下（可能是漏填）', () => {
    const r = check({ recurrence: '未提供', sessionType: '早市' });
    expect(r.ok && r.payload.raw).toEqual({
      venue_short_id: 'k7m2p9qa',
      venue_name: '逢甲夜市',
      session_type: 'morning_market',
      recurrence: { kind: 'unknown' },
    });
    expect(r.ok && r.detail).toBe('早市・營業日、營業時間還沒有資料');
    expect(check({ recurrence: '' })).toMatchObject({ ok: false });
  });

  it('備註 200 字可以', () => {
    expect(rawOf({ note: '字'.repeat(200) }).note).toHaveLength(200);
  });
});

describe('checkSessionRow：擋下的列', () => {
  it('場地沒填、代碼有空白、名稱太長', () => {
    expect(errorsOf({ venueCode: '', venueName: '' })).toEqual(['缺少場地：請填「場地代碼」或「場地名稱」']);
    expect(errorsOf({ venueCode: 'k7m2 p9qa' })).toEqual(['場地代碼不能有空白或換行']);
    expect(errorsOf({ venueName: '名'.repeat(101) })).toEqual(['場地名稱超過 100 字（現在 101 字）']);
    expect(check({ venueCode: '', venueName: '' }).name).toBe('（沒有場地）（夜市）');
  });

  it('時段沒填、看不懂', () => {
    expect(errorsOf({ sessionType: '' })).toEqual(['缺少時段（早市、黃昏市場、夜市、假日市集、廟會、日間市場、其他）']);
    expect(errorsOf({ sessionType: '晚市' })).toEqual(['時段「晚市」看不懂（可以寫：早市、黃昏市場、夜市、假日市集、廟會、日間市場、其他）']);
    expect(check({ sessionType: '晚市' }).name).toBe('逢甲夜市');
  });

  it('營業日的錯誤原樣列出', () => {
    expect(errorsOf({ recurrence: '' })[0]).toMatch(/^缺少營業日/);
    expect(errorsOf({ recurrence: '週六 17:00' })).toEqual(['營業日這一欄只寫哪幾天；時間請寫在「開始時間」「結束時間」欄']);
  });

  it('時間看不懂、一樣、翌日寫錯', () => {
    expect(errorsOf({ opensAt: '五點' })).toEqual(['開始時間「五點」看不懂，請寫成 06:00 這樣（不知道就空白）']);
    expect(errorsOf({ closesAt: '25:00' })).toEqual(['結束時間「25:00」看不懂，請寫成 12:00 這樣（不知道就空白）']);
    expect(errorsOf({ opensAt: '17:00', closesAt: '17:00' })).toEqual(['開始和結束時間不能一樣']);
    expect(errorsOf({ opensAt: '0600', closesAt: '6' })).toEqual(['開始和結束時間不能一樣']);
    expect(errorsOf({ opensAt: '翌日01:00', closesAt: '05:00' })).toEqual([
      '開始時間不能寫「翌日」（隔天收攤只要結束時間比開始時間早）',
    ]);
    expect(errorsOf({ opensAt: '', closesAt: '翌日01:00' })).toEqual(['結束時間寫了「翌日」，開始時間也要填（才知道是隔天收攤）']);
    expect(errorsOf({ opensAt: '17:00', closesAt: '翌日18:00' })).toEqual([
      '結束時間寫了「翌日」，卻比開始時間晚（營業不能超過 24 小時），請確認時間',
    ]);
  });

  it('備註太長、有控制字元', () => {
    expect(errorsOf({ note: '字'.repeat(201) })).toEqual(['備註最多 200 字（現在 201 字）']);
    expect(errorsOf({ note: 'a\u0000b' })).toEqual(['備註有看不到的控制字元（可能是從別的系統複製來的），請刪掉重打']);
  });

  it('格子比標題多', () => {
    const r = checkSessionRow({ rowNo: 3, cells: [...rec(BASE).cells, '多出來'] }, templateMap(), TODAY);
    expect(r.ok ? [] : r.errors).toEqual(['這一列的格子比標題多（可能某一格有逗號，卻沒有用雙引號包起來）']);
  });

  it('好幾個問題一起列出', () => {
    expect(errorsOf({ venueCode: '', venueName: '', sessionType: '', recurrence: '', opensAt: 'x' })).toHaveLength(4);
  });
});

/** 匯出檔的一個時段（預設：現行、沒有結束日） */
function exported(patch: Partial<ExportSession>): ExportSession {
  return {
    venueShortId: 'k7m2p9qa',
    venueName: '逢甲夜市',
    districtName: '西屯區',
    sessionType: 'night_market',
    recurrence: { kind: 'daily' },
    opensAt: '17:00',
    closesAt: '01:00',
    note: null,
    validFrom: '2026-01-01',
    validUntil: null,
    verificationLevel: 'staff_verified',
    verifiedOn: '2026-12-01',
    sourceTitle: '實地訪查',
    sourceUrl: null,
    ...patch,
  };
}

function exportFile(sessions: ExportSession[]): string {
  return toCsvText([EXPORT_HEADERS.sessions, ...sessions.map((s) => sessionCells(s, TODAY))]);
}

describe('匯出檔原樣匯入', () => {
  it('現行、沒有結束日的時段：內容和匯出的一樣；已結束、還沒開始、有結束日的擋下', () => {
    const file = exportFile([
      exported({}),
      exported({ sessionType: 'morning_market', recurrence: { kind: 'weekly', byday: [6, 7] }, opensAt: '06:00', closesAt: '12:00', note: '=第一排（防公式）' }),
      exported({ recurrence: { kind: 'daily', exceptByday: [1, 3] }, opensAt: null, closesAt: null }),
      exported({ sessionType: 'temple_fair', recurrence: { kind: 'lunar_monthly', days: [1, 15] }, opensAt: '05:00', closesAt: '11:00' }),
      exported({ sessionType: 'other', recurrence: { kind: 'irregular', note: '依公告（颱風停）' }, opensAt: null, closesAt: '22:00' }),
      exported({ sessionType: 'evening_market', recurrence: { kind: 'unknown' }, opensAt: null, closesAt: null }),
      exported({ validUntil: '2026-12-01' }), // 已結束
      exported({ validFrom: '2026-12-20' }), // 還沒開始
      exported({ validUntil: '2027-01-31' }), // 現行、有結束日
    ]);
    const r = prepareSessionImport(file, TODAY);
    if (!r.ok) throw new Error(r.message);
    const { plan } = r;
    expect(plan.totalRows).toBe(9);
    expect(plan.rows.map((x) => x.raw)).toEqual([
      { venue_short_id: 'k7m2p9qa', venue_name: '逢甲夜市', district_name: '西屯區', session_type: 'night_market', recurrence: { kind: 'daily' }, opens_at: '17:00', closes_at: '01:00' },
      { venue_short_id: 'k7m2p9qa', venue_name: '逢甲夜市', district_name: '西屯區', session_type: 'morning_market', recurrence: { kind: 'weekly', byday: [6, 7] }, opens_at: '06:00', closes_at: '12:00', note: '=第一排（防公式）' },
      { venue_short_id: 'k7m2p9qa', venue_name: '逢甲夜市', district_name: '西屯區', session_type: 'night_market', recurrence: { kind: 'daily', except_byday: [1, 3] } },
      { venue_short_id: 'k7m2p9qa', venue_name: '逢甲夜市', district_name: '西屯區', session_type: 'temple_fair', recurrence: { kind: 'lunar_monthly', days: [1, 15] }, opens_at: '05:00', closes_at: '11:00' },
      { venue_short_id: 'k7m2p9qa', venue_name: '逢甲夜市', district_name: '西屯區', session_type: 'other', recurrence: { kind: 'irregular', note: '依公告（颱風停）' }, closes_at: '22:00' },
      { venue_short_id: 'k7m2p9qa', venue_name: '逢甲夜市', district_name: '西屯區', session_type: 'evening_market', recurrence: { kind: 'unknown' } },
    ]);
    expect(plan.issues).toEqual([
      { rowNo: 8, name: '逢甲夜市（夜市）', message: '這個時段已經結束（狀態：已結束），匯入只新增現行的時段' },
      {
        rowNo: 9,
        name: '逢甲夜市（夜市）',
        message: '這個時段還沒開始（狀態：還沒開始）；匯入的時段會從今天起有效，請等開始那天再匯入，或到場地管理頁處理',
      },
      {
        rowNo: 10,
        name: '逢甲夜市（夜市）',
        message: '有填適用迄日：匯入的時段沒有結束日，這一列不匯入（要結束時段，請到場地管理頁按那個時段的「修改／結束這個時段」）',
      },
    ]);
    expect(plan.hasPeriodColumns).toBe(true);
    expect(plan.ignoredColumns).toEqual(['可信度', '最後確認', '資料來源', '來源網址']);
    expect([...plan.names.entries()]).toEqual([
      [2, '逢甲夜市（夜市）'],
      [3, '逢甲夜市（早市）'],
      [4, '逢甲夜市（夜市）'],
      [5, '逢甲夜市（廟會）'],
      [6, '逢甲夜市（其他）'],
      [7, '逢甲夜市（黃昏市場）'],
    ]);
  });

  it('狀態欄被改成看不懂的字、適用起日看不懂或還沒到 → 擋下並說明', () => {
    const header = [...EXPORT_HEADERS.sessions];
    const line = (from: string, until: string, state: string) =>
      ['k7m2p9qa', '逢甲夜市', '西屯區', '夜市', '每天', '17:00', '01:00', '', from, until, state];
    const r = planSessionImport(
      header,
      [
        { rowNo: 2, cells: line('2026-01-01', '', '進行中') },
        { rowNo: 3, cells: line('明年', '', '現行') },
        { rowNo: 4, cells: line('2026/12/5', '', '現行') },
        { rowNo: 5, cells: line('2026/12/4', '', '') },
        { rowNo: 6, cells: line('', '', '') },
      ],
      TODAY,
    );
    if (!r.ok) throw new Error(r.message);
    expect(r.plan.issues.map((i) => [i.rowNo, i.message])).toEqual([
      [2, '狀態「進行中」看不懂（匯出檔的寫法是現行、已結束、還沒開始；這一欄不會匯入，可以清空）'],
      [3, '適用起日「明年」看不懂（這一欄不會匯入，可以清空，或寫成 2026-12-04）'],
      [4, '適用起日 2026-12-05 還沒到；匯入的時段會從今天起有效，請等那天再匯入，或到場地管理頁處理'],
    ]);
    expect(r.plan.rows.map((x) => x.row_no)).toEqual([5, 6]);
  });
});

describe('planSessionImport、摘要', () => {
  it(`預覽只放前 ${IMPORT_PREVIEW_ROWS} 列（含有問題的），全部的列都會檢查`, () => {
    const records = Array.from({ length: 30 }, (_, i) =>
      rec(i % 10 === 9 ? { ...BASE, sessionType: '?' } : BASE, i + 2),
    );
    const r = planSessionImport(TEMPLATE, records, TODAY);
    if (!r.ok) throw new Error(r.message);
    expect(r.plan.preview).toHaveLength(IMPORT_PREVIEW_ROWS);
    expect(r.plan.preview[0]).toEqual({ rowNo: 2, name: '逢甲夜市（夜市）', ok: true, detail: '夜市・每天・時間未提供' });
    expect(r.plan.preview[9]).toMatchObject({ rowNo: 11, ok: false, detail: '時段「?」看不懂（可以寫：早市、黃昏市場、夜市、假日市集、廟會、日間市場、其他）' });
    expect(r.plan.rows).toHaveLength(27);
    expect(r.plan.issues.map((i) => i.rowNo)).toEqual([11, 21, 31]);
    expect(r.plan.hasPeriodColumns).toBe(false);

    expect(sessionPlanSummary(r.plan)).toEqual({
      headline: '共 30 列：可以匯入 27 列、有問題 3 列（不會匯入）',
      notes: [
        '場地找不到、同名的場地不只一個，或那個場地已經有一樣的時段（類型、營業日、時間都相同），要匯入時才知道：那幾列不會新增，會列在結果裡。',
        '匯入的時段都是「待驗證」：已發佈的場地會列在「待更新清單」，草稿場地在場地管理頁看；確認過再按「確認資料仍正確」。',
      ],
      canImport: true,
    });
  });

  it('沒有可以匯入的列；有匯出檔的欄位時多一行說明', () => {
    const r = prepareSessionImport(`${EXPORT_HEADERS.sessions.join(',')}\r\nk7m2p9qa,逢甲夜市,西屯區,夜市,每天,17:00,01:00,,2026-01-01,2026-11-30,已結束,本站確認,,,\r\n`, TODAY);
    if (!r.ok) throw new Error(r.message);
    const s = sessionPlanSummary(r.plan);
    expect(s.headline).toBe('共 1 列，沒有可以匯入的列（原因列在下面）');
    expect(s.canImport).toBe(false);
    expect(s.notes).toContain('「適用起日」「適用迄日」「狀態」不會匯入，只用來擋掉已結束、還沒開始的時段（匯入的時段從現在起有效）。');
    expect(s.notes).toContain('這些欄位不會匯入：可信度、最後確認、資料來源、來源網址。');
  });

  it('整個檔案的問題：空白、只有標題、欄位對不上', () => {
    expect(prepareSessionImport('', TODAY)).toEqual({
      ok: false,
      message: `第 1 列要是欄位名稱（例：${SESSION_IMPORT_TEMPLATE_HEADER}），現在是空白的。`,
    });
    expect(prepareSessionImport(`${SESSION_IMPORT_TEMPLATE_HEADER}\r\n`, TODAY)).toEqual({ ok: false, message: '檔案沒有資料（只有標題列）。' });
    const venueFile = prepareSessionImport('名稱,類型,經度,緯度\r\n第一市場,公有零售市場,120.68,24.14\r\n', TODAY);
    expect(venueFile.ok ? null : venueFile.message).toMatch(/^找不到「時段」欄/);
    const wide = prepareSessionImport(`${Array.from({ length: 101 }, (_, i) => `c${i}`).join(',')}\r\n`, TODAY);
    expect(wide).toEqual({ ok: false, message: '第 1 列超過 100 欄，看起來不是營業時段的 CSV。' });
  });
});
