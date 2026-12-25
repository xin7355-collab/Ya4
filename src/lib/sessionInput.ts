/**
 * App「新增營業時段」表單：時間輸入解析、營業日、檢查規則、送出內容與回傳解析（純函式）。
 *
 * 規則與伺服器 public.admin_add_session（migration 20261203000002）相同，先在手機上擋下，讓創辦人當場
 * 看到哪一欄要改；伺服器仍會再檢查一次（App 的檢查只是方便，不是安全邊界）。
 * - 時間寬鬆輸入、嚴格送出：iPhone 中文鍵盤常打出全形數字或「：」，也常省略冒號（0600、6）；
 *   這裡全部轉成 'HH:MM' 再送，伺服器只收 'HH:MM'。24:00 視為 00:00（半夜收攤）。
 * - 跨午夜不讓人勾：收攤時間早於開始時間就是隔天收攤（伺服器同一規則判斷），預覽會寫「翌日」，
 *   把 5:00 打成 17:00 這類錯誤在送出前就看得到。
 * - 營業日整理成與伺服器相同的固定寫法（星期由小到大、7 天全選＝每天），預覽與實際存的一致。
 * - 可信度、確認時間、來源、跨日旗標不在表單裡：由伺服器決定。
 */
import { evidenceUrlError, charCount, type ConfirmMethod } from '@/lib/adminVenue';
import { toHalfWidth } from '@/lib/halfWidth';
import { formatRecurrence, formatSessionWhen, formatTimeRange } from '@/lib/schedule';
import type { IsoWeekday, Recurrence, SessionType, VerificationLevel } from '@/types/domain';

export type DayMode = 'weekly' | 'lunar' | 'irregular' | 'unknown';

export interface NewSessionForm {
  sessionType: SessionType | null;
  dayMode: DayMode;
  /** 每週固定幾天（ISO 星期，1＝週一） */
  weekdays: IsoWeekday[];
  /** 農曆每月固定日（1–30） */
  lunarDays: number[];
  irregularNote: string;
  /** 使用者打的字（送出前才解析） */
  opensAt: string;
  closesAt: string;
  note: string;
  method: ConfirmMethod | null;
  evidenceUrl: string;
}

export const SESSION_LIMITS = { irregularNote: 100, note: 200 } as const;

export const DAY_MODES: readonly { value: DayMode; label: string }[] = [
  { value: 'weekly', label: '每週固定幾天' },
  { value: 'lunar', label: '農曆固定日' },
  { value: 'irregular', label: '不定期' },
  { value: 'unknown', label: '還不知道' },
];

export const ALL_WEEKDAYS: readonly IsoWeekday[] = [1, 2, 3, 4, 5, 6, 7];
export const LUNAR_DAY_OPTIONS: readonly number[] = Array.from({ length: 30 }, (_, i) => i + 1);

export function emptyNewSessionForm(): NewSessionForm {
  return {
    sessionType: null,
    dayMode: 'weekly',
    weekdays: [],
    lunarDays: [],
    irregularNote: '',
    opensAt: '',
    closesAt: '',
    note: '',
    method: null,
    evidenceUrl: '',
  };
}

export type NewSessionField = 'sessionType' | 'days' | 'opensAt' | 'closesAt' | 'note' | 'method' | 'evidenceUrl';

/** 送到 admin_add_session 的營業日（資料庫格式） */
export type RecurrencePayload =
  | { kind: 'weekly'; byday: IsoWeekday[] }
  | { kind: 'daily' }
  | { kind: 'lunar_monthly'; days: number[] }
  | { kind: 'irregular'; note: string }
  | { kind: 'unknown' };

export interface AddSessionRequest {
  venueId: string;
  session: {
    session_type: SessionType;
    recurrence: RecurrencePayload;
    opens_at: string | null;
    closes_at: string | null;
    note: string | null;
  };
  method: ConfirmMethod;
  evidenceUrl: string | null;
}

export type NewSessionValidation =
  | { ok: true; request: AddSessionRequest; closesNextDay: boolean }
  | { ok: false; errors: Partial<Record<NewSessionField, string>> };

const pad2 = (n: number) => String(n).padStart(2, '0');

/**
 * 時間輸入 → 'HH:MM'。空白＝沒有填（null）；看不懂 → { ok: false }。
 * 接受：17:30、17.30、１７：３０、1730、0600、630（6:30）、6、17；24:00 → 00:00。
 */
export function parseTimeInput(raw: string): { ok: true; value: string | null } | { ok: false } {
  const s = toHalfWidth(raw).trim();
  if (!s) return { ok: true, value: null };
  let h: number;
  let m: number;
  let match: RegExpExecArray | null;
  if ((match = /^(\d{1,2})[:.](\d{2})$/.exec(s))) {
    h = Number(match[1]);
    m = Number(match[2]);
  } else if ((match = /^(\d{1,2})$/.exec(s))) {
    h = Number(match[1]);
    m = 0;
  } else if ((match = /^(\d{1,2})(\d{2})$/.exec(s))) {
    h = Number(match[1]);
    m = Number(match[2]);
  } else {
    return { ok: false };
  }
  if (h === 24 && m === 0) return { ok: true, value: '00:00' };
  if (h > 23 || m > 59) return { ok: false };
  return { ok: true, value: `${pad2(h)}:${pad2(m)}` };
}

/** 收攤時間早於開始時間＝隔天收攤（與伺服器、資料表 CHECK 相同；兩個都有才判斷） */
export function closesNextDayOf(opensAt: string | null, closesAt: string | null): boolean {
  return opensAt !== null && closesAt !== null && closesAt < opensAt;
}

function sortedUnique<T extends number>(values: readonly T[]): T[] {
  return Array.from(new Set(values)).sort((a, b) => a - b);
}

/** 表單的營業日 → 資料庫格式；沒選好回傳錯誤訊息（與伺服器 normalize_recurrence 同一套整理規則） */
export function buildRecurrence(
  form: Pick<NewSessionForm, 'dayMode' | 'weekdays' | 'lunarDays' | 'irregularNote'>,
): { ok: true; value: RecurrencePayload } | { ok: false; error: string } {
  switch (form.dayMode) {
    case 'weekly': {
      const days = sortedUnique(form.weekdays.filter((d) => d >= 1 && d <= 7));
      if (days.length === 0) return { ok: false, error: '請選營業的星期（可以多選；每天都開就按「每天」）。' };
      if (days.length === 7) return { ok: true, value: { kind: 'daily' } };
      return { ok: true, value: { kind: 'weekly', byday: days } };
    }
    case 'lunar': {
      const days = sortedUnique(form.lunarDays.filter((d) => Number.isInteger(d) && d >= 1 && d <= 30));
      if (days.length === 0) return { ok: false, error: '請選農曆每月的哪幾天（例：初一、十五）。' };
      return { ok: true, value: { kind: 'lunar_monthly', days } };
    }
    case 'irregular': {
      const note = form.irregularNote.trim();
      if (!note) return { ok: false, error: '不定期的時段請寫一句說明（例：依廟方公告、颱風天不擺）。' };
      if (charCount(note) > SESSION_LIMITS.irregularNote) {
        return { ok: false, error: `不定期的說明最多 ${SESSION_LIMITS.irregularNote} 個字。` };
      }
      return { ok: true, value: { kind: 'irregular', note } };
    }
    case 'unknown':
      // 伺服器只收 kind：切換選項後藏起來的星期、說明不能一起送
      return { ok: true, value: { kind: 'unknown' } };
  }
}

/** 資料庫格式的營業日 → App 的 Recurrence（顯示用）；格式不對回傳 null */
export function recurrenceFromPayload(raw: unknown): Recurrence | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const ints = (v: unknown, lo: number, hi: number): number[] | null =>
    Array.isArray(v) && v.every((d) => Number.isInteger(d) && d >= lo && d <= hi) ? (v as number[]) : null;
  switch (r.kind) {
    case 'weekly': {
      const days = ints(r.byday, 1, 7);
      return days && days.length > 0 ? { kind: 'weekly', byday: days as IsoWeekday[] } : null;
    }
    case 'daily': {
      if (r.except_byday === undefined) return { kind: 'daily' };
      const except = ints(r.except_byday, 1, 7);
      return except ? { kind: 'daily', exceptByday: except as IsoWeekday[] } : null;
    }
    case 'lunar_monthly': {
      const days = ints(r.days, 1, 30);
      return days && days.length > 0 ? { kind: 'lunar_monthly', days } : null;
    }
    case 'irregular':
      return typeof r.note === 'string' && r.note.trim() ? { kind: 'irregular', note: r.note } : null;
    case 'unknown':
      return { kind: 'unknown' };
    default:
      return null;
  }
}

/** 時段內容的欄位（類型、營業日、時間、備註）；確認方式另外檢查（結束營業只要確認方式） */
export type SessionContentField = 'sessionType' | 'days' | 'opensAt' | 'closesAt' | 'note';

export type SessionContentCheck =
  | { ok: true; session: AddSessionRequest['session']; closesNextDay: boolean }
  | { ok: false; errors: Partial<Record<SessionContentField, string>> };

/** 時段內容 → 送出格式（「新增營業時段」與「修改這個時段」共用，兩邊不會一邊收、一邊擋） */
export function checkSessionContent(
  form: Pick<NewSessionForm, 'sessionType' | 'dayMode' | 'weekdays' | 'lunarDays' | 'irregularNote' | 'opensAt' | 'closesAt' | 'note'>,
): SessionContentCheck {
  const errors: Partial<Record<SessionContentField, string>> = {};

  if (!form.sessionType) errors.sessionType = '請選時段類型。';
  const recurrence = buildRecurrence(form);
  if (!recurrence.ok) errors.days = recurrence.error;

  const opens = parseTimeInput(form.opensAt);
  const closes = parseTimeInput(form.closesAt);
  // 欄位名稱與畫面上的標籤一致（開始／收攤）；錯誤顯示在窄欄位下方，所以寫短
  if (!opens.ok) errors.opensAt = '開始時間看不懂，請寫成 06:00 這樣（不知道就空白）。';
  if (!closes.ok) errors.closesAt = '收攤時間看不懂，請寫成 12:00 這樣（不知道就空白）。';
  if (opens.ok && closes.ok && opens.value !== null && opens.value === closes.value) {
    errors.closesAt = '開始和收攤時間不能一樣。';
  }

  const note = form.note.trim();
  if (charCount(note) > SESSION_LIMITS.note) errors.note = `備註最多 ${SESSION_LIMITS.note} 個字。`;

  if (Object.keys(errors).length > 0 || !form.sessionType || !recurrence.ok || !opens.ok || !closes.ok) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    closesNextDay: closesNextDayOf(opens.value, closes.value),
    session: {
      session_type: form.sessionType,
      recurrence: recurrence.value,
      opens_at: opens.value,
      closes_at: closes.value,
      note: note || null,
    },
  };
}

export type ConfirmMethodCheck =
  | { ok: true; method: ConfirmMethod; evidenceUrl: string | null }
  | { ok: false; errors: Partial<Record<'method' | 'evidenceUrl', string>> };

/** 確認方式與公告網址（新增、修改、結束營業共用） */
export function checkConfirmMethod(form: Pick<NewSessionForm, 'method' | 'evidenceUrl'>): ConfirmMethodCheck {
  if (!form.method) return { ok: false, errors: { method: '請選這筆資料是怎麼確認的。' } };
  if (form.method === 'official_notice') {
    const urlError = evidenceUrlError(form.evidenceUrl);
    if (urlError) return { ok: false, errors: { evidenceUrl: urlError } };
  }
  return {
    ok: true,
    method: form.method,
    // 只有官方公告送網址：切換確認方式後藏起來的欄位不會被偷偷送出
    evidenceUrl: form.method === 'official_notice' ? form.evidenceUrl.trim() : null,
  };
}

export function validateNewSession(venueId: string, form: NewSessionForm): NewSessionValidation {
  const content = checkSessionContent(form);
  const confirm = checkConfirmMethod(form);
  if (!content.ok || !confirm.ok) {
    return { ok: false, errors: { ...(content.ok ? {} : content.errors), ...(confirm.ok ? {} : confirm.errors) } };
  }
  return {
    ok: true,
    closesNextDay: content.closesNextDay,
    request: { venueId, session: content.session, method: confirm.method, evidenceUrl: confirm.evidenceUrl },
  };
}

/**
 * 表單目前內容的白話預覽（營業日、時間），看得懂的部分才有值。
 * 讓創辦人送出前看到實際會存的樣子：7 天全選會變「每天」、收攤比開始早會寫「翌日」
 * （把 05:00 打成 17:00 這類錯誤在這裡就看得出來）。
 * when：營業日和時間都看得懂時的整句，和場地頁同一種寫法；還有一樣沒填好是 null。
 */
export function sessionDraftPreview(
  form: Pick<NewSessionForm, 'dayMode' | 'weekdays' | 'lunarDays' | 'irregularNote' | 'opensAt' | 'closesAt'>,
): { days: string | null; time: string | null; when: string | null; closesNextDay: boolean } {
  const rec = buildRecurrence(form);
  const display = rec.ok ? recurrenceFromPayload(rec.value) : null;
  const opens = parseTimeInput(form.opensAt);
  const closes = parseTimeInput(form.closesAt);
  if (!opens.ok || !closes.ok || (opens.value !== null && opens.value === closes.value)) {
    return { days: display ? formatRecurrence(display) : null, time: null, when: null, closesNextDay: false };
  }
  const nextDay = closesNextDayOf(opens.value, closes.value);
  return {
    days: display ? formatRecurrence(display) : null,
    time: formatTimeRange(opens.value, closes.value, nextDay),
    when: display
      ? formatSessionWhen({ recurrence: display, opensAt: opens.value, closesAt: closes.value, closesNextDay: nextDay })
      : null,
    closesNextDay: nextDay,
  };
}

/** admin_add_session 的回傳（顯示「已新增」用） */
export interface AddedSession {
  id: string;
  venueId: string;
  sessionType: SessionType;
  recurrence: Recurrence;
  opensAt: string | null;
  closesAt: string | null;
  closesNextDay: boolean;
  note: string | null;
  verificationLevel: VerificationLevel;
  verifiedAt: string;
}

export class AddedSessionFormatError extends Error {
  constructor() {
    super('新增營業時段的回傳格式不對');
    this.name = 'AddedSessionFormatError';
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
// Record 而不是陣列：資料庫新增類型或等級時，TypeScript 會要求這裡一起補上
const SESSION_TYPE_SET: Readonly<Record<SessionType, true>> = {
  morning_market: true,
  evening_market: true,
  night_market: true,
  weekend_fair: true,
  temple_fair: true,
  daytime_market: true,
  other: true,
};
const LEVEL_SET: Readonly<Record<VerificationLevel, true>> = {
  official_confirmed: true,
  staff_verified: true,
  community_reported: true,
  unverified: true,
};
const isKey = <T extends string>(set: Readonly<Record<T, true>>, v: unknown): v is T =>
  typeof v === 'string' && Object.prototype.hasOwnProperty.call(set, v);

export function parseAddedSession(raw: unknown): AddedSession {
  if (!raw || typeof raw !== 'object') throw new AddedSessionFormatError();
  const r = raw as Record<string, unknown>;
  const time = (v: unknown): string | null | undefined =>
    v === null ? null : typeof v === 'string' && HHMM_RE.test(v) ? v : undefined;
  const recurrence = recurrenceFromPayload(r.recurrence);
  const opensAt = time(r.opens_at);
  const closesAt = time(r.closes_at);
  if (
    typeof r.id !== 'string' ||
    !UUID_RE.test(r.id) ||
    typeof r.venue_id !== 'string' ||
    !isKey(SESSION_TYPE_SET, r.session_type) ||
    !recurrence ||
    opensAt === undefined ||
    closesAt === undefined ||
    typeof r.closes_next_day !== 'boolean' ||
    !(r.note === null || typeof r.note === 'string') ||
    !isKey(LEVEL_SET, r.verification_level) ||
    typeof r.verified_at !== 'string'
  ) {
    throw new AddedSessionFormatError();
  }
  return {
    id: r.id,
    venueId: r.venue_id,
    sessionType: r.session_type,
    recurrence,
    opensAt,
    closesAt,
    closesNextDay: r.closes_next_day,
    note: r.note,
    verificationLevel: r.verification_level,
    verifiedAt: r.verified_at,
  };
}
