/**
 * CSV 匯入營業時段（純函式）：標題對應、逐列檢查、送出內容、預覽與摘要。
 *
 * 規則和 App 的「新增營業時段」表單相同（sessionInput.ts）；伺服器 admin_apply_import_batch 用同一支
 * private.normalize_session 再檢查一次（migration 20261204000002）。這裡先擋看得出來的問題，
 * 預覽時就知道哪一列要改；場地找不到、同名不只一個、已經有一樣的時段，要等伺服器找過才知道。
 *
 * - 檔案格式＝CSV 匯出檔的前 8 欄（場地代碼、場地名稱、行政區、時段、營業日、開始時間、結束時間、備註）。
 *   整個匯出檔拿來匯入也可以：「適用起日」「適用迄日」「狀態」不匯入，只用來擋掉已結束、還沒開始、
 *   有結束日的時段（匯入的時段沒有期間限制，照原樣匯入會變成「現在有效」）；可信度等最後 4 欄不匯入。
 * - 營業日：recurrenceText.ts（讀得回匯出檔的每一種寫法）。
 * - 時間：表單的寬鬆寫法都收（17:30、1730、6），另外收試算表常見的「下午 05:30:00」「5:30 PM」「5點半」、
 *   匯出檔以外的「翌日01:00」。結束時間早於開始時間＝隔天收攤（和表單、資料表規則相同，不用另外標）。
 */
import { SESSION_TYPES, SESSION_TYPE_ORDER } from '@/constants/kinds';
import { charCount } from '@/lib/adminVenue';
import { csvParseProblemMessage, parseCsv, toCsvText, type CsvAbout, type CsvRecord } from '@/lib/csvParse';
import { toHalfWidth } from '@/lib/halfWidth';
import {
  EXTRA_CELLS_MESSAGE,
  IMPORT_MAX_ROWS,
  IMPORT_PREVIEW_ROWS,
  PERIOD_COLUMNS,
  VENUE_REF_COLUMNS,
  cellOf,
  checkVenueRef,
  fmtCount,
  hasBadControl,
  hasExtraCells,
  mapHeader,
  periodErrors,
  type HeaderMap,
  type ImportColumn,
  type ImportIssue,
  type ImportPlanSummary,
  type ImportPreviewRow,
  type PeriodField,
  type VenueRefField,
  type VenueRefPayload,
} from '@/lib/importCsvShared';
import { normalizeZh } from '@/lib/normalizeZh';
import { parseRecurrenceText, toRecurrence, type ImportRecurrence } from '@/lib/recurrenceText';
import { formatSessionWhen } from '@/lib/schedule';
import { SESSION_LIMITS, closesNextDayOf, parseTimeInput } from '@/lib/sessionInput';
import type { SessionType } from '@/types/domain';

export type SessionImportField = VenueRefField | 'sessionType' | 'recurrence' | 'opensAt' | 'closesAt' | 'note';
type SessionHeaderField = SessionImportField | PeriodField;

const TYPE_LABELS = SESSION_TYPE_ORDER.map((t) => SESSION_TYPES[t].label).join('、');

/** 範本與說明的欄位（＝CSV 匯出檔的前 8 欄，欄名相同） */
export const SESSION_IMPORT_COLUMNS: readonly ImportColumn<SessionImportField>[] = [
  ...VENUE_REF_COLUMNS,
  {
    field: 'sessionType',
    label: '時段',
    required: true,
    aliases: ['時段類型', 'session_type'],
    hint: TYPE_LABELS,
  },
  {
    field: 'recurrence',
    label: '營業日',
    required: true,
    aliases: ['營業星期', 'recurrence'],
    hint: '每週六、日／週一至週五／每天／每天（週一公休）／農曆每月初一、十五／不定期（依廟方公告）',
  },
  {
    field: 'opensAt',
    label: '開始時間',
    required: false,
    aliases: ['開始', '開市時間', 'opens_at'],
    hint: '例：06:00、17:30（不知道就空白）',
  },
  {
    field: 'closesAt',
    label: '結束時間',
    required: false,
    aliases: ['結束', '收攤時間', '收攤', 'closes_at'],
    hint: '例：12:00；比開始時間早＝隔天收攤（夜市寫 01:00 就好）',
  },
  { field: 'note', label: '備註', required: false, aliases: ['說明', 'note'], hint: `最多 ${SESSION_LIMITS.note} 字` },
];

const HEADER_COLUMNS: readonly ImportColumn<SessionHeaderField>[] = [...SESSION_IMPORT_COLUMNS, ...PERIOD_COLUMNS];

export const SESSION_IMPORT_TEMPLATE_HEADER = SESSION_IMPORT_COLUMNS.map((c) => c.label).join(',');
/** 「分享範本檔」：只有標題列（不放範例列，免得範例被當成真的時段匯入） */
export const SESSION_IMPORT_TEMPLATE_CSV = toCsvText([SESSION_IMPORT_COLUMNS.map((c) => c.label)]);
/** 「複製標題列」：用 Tab 分開，貼到試算表的第 1 列會自動分成好幾欄 */
export const SESSION_IMPORT_HEADER_TSV = SESSION_IMPORT_COLUMNS.map((c) => c.label).join('\t');

export type SessionHeaderMap = HeaderMap<SessionHeaderField>;
export type SessionHeaderResult = { ok: true; map: SessionHeaderMap } | { ok: false; message: string };

/** 整個檔案讀不了時的說明（標題列的例子、「看起來不是營業時段的 CSV」） */
export const SESSION_CSV_ABOUT: CsvAbout = { headerExample: SESSION_IMPORT_TEMPLATE_HEADER, what: '營業時段' };

const TEMPLATE_EXAMPLE = `第 1 列要是欄位名稱，例：${SESSION_IMPORT_TEMPLATE_HEADER}`;

export function mapSessionHeader(header: readonly string[]): SessionHeaderResult {
  const map = mapHeader(header, HEADER_COLUMNS);
  const { index } = map;
  if (index.venueCode === undefined && index.venueName === undefined) {
    return { ok: false, message: `找不到「場地代碼」或「場地名稱」欄（至少要有一欄，才知道是哪個場地的時段）。${TEMPLATE_EXAMPLE}` };
  }
  if (index.sessionType === undefined) return { ok: false, message: `找不到「時段」欄（${TYPE_LABELS}）。${TEMPLATE_EXAMPLE}` };
  if (index.recurrence === undefined) return { ok: false, message: `找不到「營業日」欄。${TEMPLATE_EXAMPLE}` };
  return { ok: true, map };
}

// ---------------------------------------------------------------------------
// 時段類型、時間
// ---------------------------------------------------------------------------

const SESSION_TYPE_BY_KEY: ReadonlyMap<string, SessionType> = new Map<string, SessionType>([
  ...SESSION_TYPE_ORDER.flatMap((t) => [
    [normalizeZh(SESSION_TYPES[t].label), t] as const,
    [normalizeZh(t), t] as const,
  ]),
  [normalizeZh('黃昏市'), 'evening_market'],
  [normalizeZh('黃昏市集'), 'evening_market'],
  [normalizeZh('觀光夜市'), 'night_market'],
  [normalizeZh('假日市場'), 'weekend_fair'],
]);

export function parseSessionType(cell: string): SessionType | null {
  return SESSION_TYPE_BY_KEY.get(normalizeZh(cell)) ?? null;
}

export type ImportTimeParse = { ok: true; value: string | null; nextDay: boolean } | { ok: false };

const pad2 = (n: number) => String(n).padStart(2, '0');
/** 上午／下午：中文寫在前面，英文寫在前面或後面（試算表的「下午 05:30:00」「5:30 PM」） */
const MERIDIEM_RE = /^(上午|早上|凌晨|清晨|半夜|下午|傍晚|中午|晚上|am|a\.m\.|pm|p\.m\.)|(am|a\.m\.|pm|p\.m\.)$/i;
const AM_WORDS: ReadonlySet<string> = new Set(['上午', '早上', '凌晨', '清晨', '半夜', 'am', 'a.m.']);

/**
 * 時間格子 → 'HH:MM'（空白＝null）。除了表單的寫法（parseTimeInput），另外收：
 * - 試算表存成 CSV 的寫法：「下午 05:30:00」「5:30 PM」「17:30:00」（秒數要是 00）
 * - 手打的「5點」「5點半」「17點30分」「17時」
 * - 開頭的「翌日／隔天／隔日／次日」（nextDay＝true，呼叫端檢查是不是真的比開始時間早）
 */
export function parseImportTime(raw: string): ImportTimeParse {
  let s = toHalfWidth(raw).trim().replace(/\s+/g, '');
  if (!s) return { ok: true, value: null, nextDay: false };
  let nextDay = false;
  const nd = /^(?:翌日|隔天|隔日|次日)/.exec(s);
  if (nd) {
    nextDay = true;
    s = s.slice(nd[0].length);
  }
  let meridiem: 'am' | 'pm' | 'night' | null = null;
  const md = MERIDIEM_RE.exec(s);
  if (md) {
    const word = (md[1] ?? md[2] ?? '').toLowerCase();
    // 「晚上 12 點」是半夜 0 點（下午 12 點是中午）
    meridiem = word === '晚上' ? 'night' : AM_WORDS.has(word) ? 'am' : 'pm';
    s = s.slice(0, md.index) + s.slice(md.index + md[0].length);
  }

  let h: number;
  let min: number;
  let match: RegExpExecArray | null;
  if ((match = /^(\d{1,2})[點時](?:(\d{1,2})分?|(半))?$/.exec(s))) {
    h = Number(match[1]);
    min = match[3] ? 30 : match[2] ? Number(match[2]) : 0;
  } else if ((match = /^(\d{1,2}):(\d{2}):(\d{2})$/.exec(s))) {
    if (match[3] !== '00') return { ok: false };
    h = Number(match[1]);
    min = Number(match[2]);
  } else {
    const base = parseTimeInput(s);
    if (!base.ok || base.value === null) return { ok: false };
    h = Number(base.value.slice(0, 2));
    min = Number(base.value.slice(3));
    // parseTimeInput 把 24:00 當成 00:00；下面上午／下午的換算要看原本寫的 24
    if (h === 0 && /^24/.test(s)) h = 24;
  }
  if (meridiem) {
    // 12 小時制：0–12 點；上午 12 點＝0 點、下午 1–11 點加 12、晚上 12 點＝0 點
    if (h > 12) return { ok: false };
    if (meridiem === 'am') h = h === 12 ? 0 : h;
    else if (meridiem === 'pm') h = h === 12 ? 12 : h + 12;
    else h = h === 12 ? 0 : h + 12;
  }
  if (h === 24 && min === 0) h = 0;
  if (h > 23 || min > 59) return { ok: false };
  return { ok: true, value: `${pad2(h)}:${pad2(min)}`, nextDay };
}

// ---------------------------------------------------------------------------
// 逐列檢查
// ---------------------------------------------------------------------------

/** 送給 admin_import_rows 的一列（DATABASE.md §6.7：場地 4 個鍵＋表單的鍵；空白的不送） */
export interface SessionImportRow {
  row_no: number;
  raw: VenueRefPayload & {
    session_type: SessionType;
    recurrence: ImportRecurrence;
    opens_at?: string;
    closes_at?: string;
    note?: string;
  };
}

export type SessionRowCheck =
  | { ok: true; rowNo: number; name: string; payload: SessionImportRow; detail: string }
  | { ok: false; rowNo: number; name: string; errors: string[] };

/** 要結束或修改時段要去哪裡做（擋下有結束日的列時說明） */
const SESSION_END_HINT = '要結束時段，請到場地管理頁按那個時段的「修改／結束這個時段」';

/** 一列 → 要送的內容或問題（today：台灣日期 'YYYY-MM-DD'，判斷適用起日是不是還沒到） */
export function checkSessionRow(record: CsvRecord, map: SessionHeaderMap, today: string): SessionRowCheck {
  const cell = (f: SessionHeaderField) => cellOf(record, map, f);
  const errors: string[] = [];

  const venue = checkVenueRef(cell('venueCode'), cell('venueName'), cell('district'));
  if (!venue.ok) errors.push(...venue.errors);

  const typeText = cell('sessionType').trim();
  const type = parseSessionType(typeText);
  if (!typeText) errors.push(`缺少時段（${TYPE_LABELS}）`);
  else if (!type) errors.push(`時段「${typeText}」看不懂（可以寫：${TYPE_LABELS}）`);

  const rec = parseRecurrenceText(cell('recurrence'));
  if (!rec.ok) errors.push(rec.error);

  const opensText = cell('opensAt').trim();
  const closesText = cell('closesAt').trim();
  const opens = parseImportTime(opensText);
  const closes = parseImportTime(closesText);
  if (!opens.ok) errors.push(`開始時間「${opensText}」看不懂，請寫成 06:00 這樣（不知道就空白）`);
  else if (opens.nextDay) errors.push('開始時間不能寫「翌日」（隔天收攤只要結束時間比開始時間早）');
  if (!closes.ok) errors.push(`結束時間「${closesText}」看不懂，請寫成 12:00 這樣（不知道就空白）`);
  if (opens.ok && closes.ok && !opens.nextDay) {
    if (opens.value !== null && opens.value === closes.value) errors.push('開始和結束時間不能一樣');
    else if (closes.nextDay) {
      // 「翌日」只是讀得懂匯出以外的寫法；比開始時間晚的「翌日」表示營業超過 24 小時，資料存不下
      if (opens.value === null) errors.push('結束時間寫了「翌日」，開始時間也要填（才知道是隔天收攤）');
      else if (!closesNextDayOf(opens.value, closes.value)) {
        errors.push('結束時間寫了「翌日」，卻比開始時間晚（營業不能超過 24 小時），請確認時間');
      }
    }
  }

  const note = cell('note').trim();
  if (hasBadControl(note)) errors.push('備註有看不到的控制字元（可能是從別的系統複製來的），請刪掉重打');
  else if (charCount(note) > SESSION_LIMITS.note) {
    errors.push(`備註最多 ${SESSION_LIMITS.note} 字（現在 ${charCount(note)} 字）`);
  }

  errors.push(
    ...periodErrors(
      { validFrom: cell('validFrom'), validUntil: cell('validUntil'), periodState: cell('periodState') },
      today,
      '時段',
      SESSION_END_HINT,
    ),
  );
  if (hasExtraCells(record, map.width)) errors.push(EXTRA_CELLS_MESSAGE);

  const name = sessionRowName(venue.label, type);
  if (errors.length > 0 || !venue.ok || !type || !rec.ok || !opens.ok || !closes.ok) {
    return { ok: false, rowNo: record.rowNo, name, errors };
  }
  const raw: SessionImportRow['raw'] = { ...venue.ref, session_type: type, recurrence: rec.value };
  if (opens.value !== null) raw.opens_at = opens.value;
  if (closes.value !== null) raw.closes_at = closes.value;
  if (note) raw.note = note;
  const when = formatSessionWhen({
    recurrence: toRecurrence(rec.value),
    opensAt: opens.value,
    closesAt: closes.value,
    closesNextDay: closesNextDayOf(opens.value, closes.value),
  });
  return {
    ok: true,
    rowNo: record.rowNo,
    name,
    payload: { row_no: record.rowNo, raw },
    detail: `${SESSION_TYPES[type].label}・${when}`,
  };
}

/** 清單上的稱呼：「場地名稱（夜市）」；沒有場地寫「（沒有場地）」 */
function sessionRowName(venueLabel: string, type: SessionType | null): string {
  const venue = venueLabel || '（沒有場地）';
  return type ? `${venue}（${SESSION_TYPES[type].label}）` : venue;
}

// ---------------------------------------------------------------------------
// 整個檔案
// ---------------------------------------------------------------------------

export interface SessionImportPlan {
  /** 資料列數（不含標題與空白列） */
  totalRows: number;
  /** 可以匯入的列（照列號排） */
  rows: SessionImportRow[];
  /** 匯入前就擋下的列 */
  issues: ImportIssue[];
  /** 不會匯入的欄位 */
  ignoredColumns: string[];
  /** 檔案裡有匯出檔才有的「適用起日」「適用迄日」「狀態」（只拿來擋，不匯入） */
  hasPeriodColumns: boolean;
  /** 前 20 列（含有問題的） */
  preview: ImportPreviewRow[];
  /** 可以匯入的列：列號 → 「場地（時段）」（匯入結果用） */
  names: Map<number, string>;
}

export type SessionImportPlanResult = { ok: true; plan: SessionImportPlan } | { ok: false; message: string };

export function planSessionImport(
  header: readonly string[],
  records: readonly CsvRecord[],
  today: string,
): SessionImportPlanResult {
  const mapped = mapSessionHeader(header);
  if (!mapped.ok) return mapped;
  const { index } = mapped.map;
  const plan: SessionImportPlan = {
    totalRows: records.length,
    rows: [],
    issues: [],
    ignoredColumns: mapped.map.ignored,
    hasPeriodColumns: index.validFrom !== undefined || index.validUntil !== undefined || index.periodState !== undefined,
    preview: [],
    names: new Map(),
  };
  for (const record of records) {
    const check = checkSessionRow(record, mapped.map, today);
    if (check.ok) {
      plan.rows.push(check.payload);
      plan.names.set(check.rowNo, check.name);
    } else {
      plan.issues.push({ rowNo: check.rowNo, name: check.name, message: check.errors.join('；') });
    }
    if (plan.preview.length < IMPORT_PREVIEW_ROWS) {
      plan.preview.push({
        rowNo: check.rowNo,
        name: check.name,
        ok: check.ok,
        detail: check.ok ? check.detail : check.errors.join('；'),
      });
    }
  }
  return { ok: true, plan };
}

/** CSV 文字（已經過 decodeCsvBytes）→ 匯入計畫；整個檔案的問題回傳白話說明 */
export function prepareSessionImport(text: string, today: string): SessionImportPlanResult {
  const parsed = parseCsv(text, IMPORT_MAX_ROWS);
  if (!parsed.ok) {
    return { ok: false, message: csvParseProblemMessage(parsed, SESSION_CSV_ABOUT) };
  }
  return planSessionImport(parsed.header, parsed.rows, today);
}

export function sessionPlanSummary(plan: SessionImportPlan): ImportPlanSummary {
  const ok = plan.rows.length;
  const bad = plan.issues.length;
  const headline =
    ok === 0
      ? `共 ${fmtCount(plan.totalRows)} 列，沒有可以匯入的列（原因列在下面）`
      : `共 ${fmtCount(plan.totalRows)} 列：可以匯入 ${fmtCount(ok)} 列${bad > 0 ? `、有問題 ${fmtCount(bad)} 列（不會匯入）` : ''}`;
  const notes = [
    '場地找不到、同名的場地不只一個，或那個場地已經有一樣的時段（類型、營業日、時間都相同），要匯入時才知道：那幾列不會新增，會列在結果裡。',
    '匯入的時段都是「待驗證」：已發佈的場地會列在「待更新清單」，草稿場地在場地管理頁看；確認過再按「確認資料仍正確」。',
  ];
  if (plan.hasPeriodColumns) {
    notes.push('「適用起日」「適用迄日」「狀態」不會匯入，只用來擋掉已結束、還沒開始的時段（匯入的時段從現在起有效）。');
  }
  if (plan.ignoredColumns.length > 0) notes.push(`這些欄位不會匯入：${plan.ignoredColumns.join('、')}。`);
  return { headline, notes, canImport: ok > 0 };
}
