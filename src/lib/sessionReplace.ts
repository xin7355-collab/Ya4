/**
 * App「修改／結束這個時段」（營業時段的從某天起改、更正、結束營業）：表單帶入、檢查規則、送出內容與回傳解析（純函式）。
 *
 * 時段內容（類型、營業日、時間、備註）與「新增營業時段」同一套規則：直接用 checkSessionContent，新增與修改
 * 不會一邊收、一邊擋。這裡只多處理「怎麼改」，規則與伺服器 admin_replace_session（migration 20261203000009）相同：
 * 先在手機上擋，讓創辦人當場看到哪裡要改；伺服器仍會再檢查一次。
 * - 從某天起改（change）：時間或營業日變了。原本的時段到生效日前一天為止、留著當紀錄；新的時段從生效日開始。
 *   生效日要晚於原本時段的開始日（同一天開始＝原本就填錯了，請選更正）、在今天前後一年內、在原本時段結束之前。
 * - 更正（correct）：原本就填錯了。原本的時段刪掉（只留在稽核紀錄，不再當成「曾經有效」），新內容沿用原本的期間。
 * - 結束營業（end）：這個時段不開了。問的是「最後一天營業」（與伺服器的錯誤訊息同一個說法），送出的是隔天
 *   （不再營業的第一天；期間的結束日不含）。最後一天不能早於這個時段的開始日、要在今天前後一年內、而且要比原本
 *   設定的最後一天早（只能提早：延後會跟接在後面的新時段重疊，伺服器擋，要延後請找 Claude）。
 *   不送時段內容（伺服器規定結束不能帶內容）：表單上藏起來的內容欄不檢查、也不送出。
 * - 內容跟原本一模一樣：擋下，請人改用「確認資料仍正確」（不然會多出一段一模一樣的歷史）。比較的是「原本的時段
 *   帶進表單、再照同一套規則整理」的結果，舊資料的寫法差異（星期沒排序、備註前後有空白）不會被當成有改。
 * - 改完會和這個場地另一個類型、營業日、時間都相同的時段期間重疊：擋下（伺服器也擋，PT409）。營業日的比法與伺服器
 *   private.normalize_recurrence 相同（recurrenceKey）。
 * - 已結束的時段不開放修改（canEditSession；伺服器也擋，PT409）。
 * - 送出的版本號是「打開表單時」讀到的：別人先改過、或剛剛已經改好了 → 伺服器擋下，不會蓋掉較新的內容。
 * - 日期一律 'YYYY-MM-DD' 字串比較與加減（src/lib/datetime.ts），不經 new Date('YYYY-MM-DD')（CLAUDE.md §5）。
 */
import type { ConfirmMethod } from '@/lib/adminVenue';
import { isPeriodEnded } from '@/lib/adminVenueList';
import { parseDateInput } from '@/lib/dateInput';
import {
  addDays,
  firstOfNextMonth,
  formatDate,
  formatDateRange,
  lastOfMonth,
  periodsOverlap,
  taipeiToday,
  type Period,
} from '@/lib/datetime';
import {
  ALL_WEEKDAYS,
  checkConfirmMethod,
  checkSessionContent,
  emptyNewSessionForm,
  parseAddedSession,
  type AddSessionRequest,
  type AddedSession,
  type NewSessionField,
  type NewSessionForm,
  type RecurrencePayload,
  type SessionContentCheck,
} from '@/lib/sessionInput';
import type { Recurrence, VenueSession } from '@/types/domain';

export type SessionReplaceMode = 'change' | 'correct' | 'end';

export const SESSION_REPLACE_MODE_OPTIONS: readonly { value: SessionReplaceMode; label: string; hint: string }[] = [
  { value: 'change', label: '時間或營業日改了', hint: '原本的時段留著當紀錄，新的時間從你選的那一天開始' },
  { value: 'correct', label: '原本就填錯了', hint: '直接換成正確的內容，填錯的不會再出現在場地頁' },
  { value: 'end', label: '這個時段不開了', hint: '過了最後一天營業，場地頁就不再列出這個時段（原本的留著當紀錄）；時段內容不用再填' },
];

/** 「怎麼改」：修改方式與日期（使用者打的字）。兩個日期分開存：切換方式時，意思不同的日期不會被帶過去 */
export interface SessionReplaceChoice {
  mode: SessionReplaceMode | null;
  /** 從某天起改：新的時間從哪一天開始 */
  effectiveFrom: string;
  /** 結束營業：最後一天營業 */
  lastDay: string;
}

export function emptySessionReplaceChoice(): SessionReplaceChoice {
  return { mode: null, effectiveFrom: '', lastDay: '' };
}

/** content：內容跟原本一樣、或會和另一個一樣的時段重疊（不屬於任何一格，顯示在送出按鈕上方） */
export type ReplaceSessionField = NewSessionField | 'mode' | 'effectiveFrom' | 'lastDay' | 'content';
export type ReplaceSessionErrors = Partial<Record<ReplaceSessionField, string>>;

export interface ReplaceSessionRequest {
  sessionId: string;
  /** 打開表單時讀到的版本號 */
  version: number;
  mode: SessionReplaceMode;
  /** 從某天起改：新時段的第一天；結束營業：不再營業的第一天（最後一天營業的隔天）；更正：null */
  effectiveFrom: string | null;
  /** 從某天起改、更正：新時段的完整內容（整份換掉；格式同 admin_add_session）；結束營業：null */
  session: AddSessionRequest['session'] | null;
  method: ConfirmMethod;
  evidenceUrl: string | null;
}

export type ReplaceSessionValidation =
  | { ok: true; request: ReplaceSessionRequest }
  | { ok: false; errors: ReplaceSessionErrors };

/** 標紅色的欄位有幾個（content 不是欄位，另外顯示在送出按鈕上方，不算進去） */
export function countReplaceSessionErrors(e: ReplaceSessionErrors): number {
  return Object.keys(e).filter((f) => f !== 'content').length;
}

/** 可以「修改／結束這個時段」：現行與未來才開始的時段（已結束的是歷史紀錄，不開放修改） */
export function canEditSession(session: Pick<VenueSession, 'validUntil'>, now: Date): boolean {
  return !isPeriodEnded(session, now);
}

/** 原本的時段已經在哪一天結束（最後一天）；沒有結束日是 null */
function lastDayOf(session: Pick<VenueSession, 'validUntil'>): string | null {
  return session.validUntil ? addDays(session.validUntil, -1) : null;
}

/**
 * 把現有時段帶進表單（「修改這個時段」打開時）；確認方式每次都要重選：這次是怎麼確認的，不能沿用上次的。
 * 「每天（扣掉公休日）」在表單上是「每週固定幾天」：每天＝7 天全選、週一公休＝其他 6 天（意思一樣）。
 */
export function sessionToForm(
  session: Pick<VenueSession, 'sessionType' | 'recurrence' | 'opensAt' | 'closesAt' | 'note'>,
): NewSessionForm {
  const base: NewSessionForm = {
    ...emptyNewSessionForm(),
    sessionType: session.sessionType,
    opensAt: session.opensAt ?? '',
    closesAt: session.closesAt ?? '',
    note: session.note ?? '',
  };
  const r = session.recurrence;
  switch (r.kind) {
    case 'weekly':
      return { ...base, dayMode: 'weekly', weekdays: [...r.byday] };
    case 'daily': {
      const closed = new Set(r.exceptByday ?? []);
      return { ...base, dayMode: 'weekly', weekdays: ALL_WEEKDAYS.filter((d) => !closed.has(d)) };
    }
    case 'lunar_monthly':
      return { ...base, dayMode: 'lunar', lunarDays: [...r.days] };
    case 'irregular':
      return { ...base, dayMode: 'irregular', irregularNote: r.note ?? '' };
    case 'unknown':
      return { ...base, dayMode: 'unknown' };
  }
}

/**
 * 營業日的比對寫法（與伺服器 private.normalize_recurrence 相同）：星期、農曆日由小到大；每週 7 天＝每天；
 * 每天但公休清單是空的＝每天；不定期的說明去掉前後空白。
 * 「每天、週一公休」與「週二到週日」寫法不同，伺服器的重複檢查當成不同的營業日，這裡也一樣（兩邊一致才不會
 * 一邊擋、一邊收）。
 */
export function recurrenceKey(r: Recurrence | RecurrencePayload): string {
  const sorted = (xs: readonly number[]) => [...xs].sort((a, b) => a - b).join(',');
  switch (r.kind) {
    case 'weekly':
      return r.byday.length === 7 ? 'daily' : `weekly:${sorted(r.byday)}`;
    case 'daily': {
      const closed = 'exceptByday' in r ? (r.exceptByday ?? []) : [];
      return closed.length === 0 ? 'daily' : `daily-except:${sorted(closed)}`;
    }
    case 'lunar_monthly':
      return `lunar:${sorted(r.days)}`;
    case 'irregular':
      return `irregular:${(r.note ?? '').trim()}`;
    case 'unknown':
      return 'unknown';
  }
}

export interface ValidateReplaceSessionOptions {
  /** 這個場地現有的時段（場地管理頁讀到的，可以含要改的這個）：改完會和另一個一樣的時段期間重疊就先擋 */
  existing?: readonly Pick<
    VenueSession,
    'id' | 'sessionType' | 'recurrence' | 'opensAt' | 'closesAt' | 'validFrom' | 'validUntil'
  >[];
  /** 判斷「今天」用的時間：畫面傳共用時鐘（useClock），送出時傳 new Date()；不在這裡預設，見 src/lib/clock.ts */
  now: Date;
}

/** 從某天起改的生效日 → 'YYYY-MM-DD'，或錯誤訊息（順序與伺服器相同） */
function checkEffectiveFrom(original: VenueSession, raw: string, today: string): { value: string } | { error: string } {
  const p = parseDateInput(raw, today);
  if (!p.ok) return { error: p.error };
  if (!p.value) return { error: '請填新的時間從哪一天開始（例：2027/1/1）。' };
  if (original.validFrom !== null && p.value <= original.validFrom) {
    return {
      error: `要晚於原本時段的開始日（${formatDate(original.validFrom)}）；原本就填錯了，請選「原本就填錯了」。`,
    };
  }
  if (p.value < addDays(today, -365)) return { error: '最早只能是一年前。' };
  if (p.value > addDays(today, 365)) return { error: '最晚只能是一年內。' };
  const last = lastDayOf(original);
  if (original.validUntil !== null && p.value >= original.validUntil) {
    return { error: `要在這個時段結束（${formatDate(last)}）之前；那之後的營業時間請新增時段。` };
  }
  return { value: p.value };
}

/** 結束營業的最後一天 → 不再營業的第一天（送出的日期），或錯誤訊息（順序與伺服器相同） */
function checkLastDay(original: VenueSession, raw: string, today: string): { value: string } | { error: string } {
  const p = parseDateInput(raw, today);
  if (!p.ok) return { error: p.error };
  if (!p.value) return { error: '請填最後一天營業是哪一天（例：2026/12/31）。' };
  if (original.validFrom !== null && p.value < original.validFrom) {
    return { error: `不能早於這個時段的開始日（${formatDate(original.validFrom)}）。` };
  }
  if (p.value < addDays(today, -365)) return { error: '最早只能是一年前。' };
  if (p.value > addDays(today, 365)) return { error: '最晚只能是一年內。' };
  const next = addDays(p.value, 1);
  if (original.validUntil !== null && next >= original.validUntil) {
    return {
      error: `這個時段原本就設定最後一天是 ${formatDate(lastDayOf(original))}；只能改成更早的日期（要延後請找 Claude）。`,
    };
  }
  return { value: next };
}

/**
 * @param original 打開表單時讀到的時段（送出的版本號用它的；畫面不要傳背景重新整理後的新資料）
 */
export function validateReplaceSession(
  original: VenueSession,
  form: NewSessionForm,
  choice: SessionReplaceChoice,
  opts: ValidateReplaceSessionOptions,
): ReplaceSessionValidation {
  const now = opts.now;
  const today = taipeiToday(now);
  const errors: ReplaceSessionErrors = {};

  const ended = !canEditSession(original, now);
  const mode = ended ? null : choice.mode;
  let effectiveFrom: string | null = null;
  if (ended) {
    errors.mode = `這個時段已經在 ${formatDate(lastDayOf(original))} 結束，不能再修改；現在的營業時間請修改現行的時段，或新增時段。`;
  } else if (!mode) {
    errors.mode = '請選要怎麼改：時間或營業日改了、原本就填錯了，還是這個時段不開了。';
  } else if (mode === 'change') {
    const r = checkEffectiveFrom(original, choice.effectiveFrom, today);
    if ('error' in r) errors.effectiveFrom = r.error;
    else effectiveFrom = r.value;
  } else if (mode === 'end') {
    const r = checkLastDay(original, choice.lastDay, today);
    if ('error' in r) errors.lastDay = r.error;
    else effectiveFrom = r.value;
  }

  // 時段內容只有「從某天起改」與「更正」才檢查、才送出（結束營業藏起來的內容不管）
  const content: SessionContentCheck | null = mode === 'change' || mode === 'correct' ? checkSessionContent(form) : null;
  if (content && !content.ok) Object.assign(errors, content.errors);
  const confirm = checkConfirmMethod(form);
  if (!confirm.ok) Object.assign(errors, confirm.errors);

  if (content?.ok) {
    const next = content.session;
    const before = checkSessionContent(sessionToForm(original));
    if (before.ok && JSON.stringify(before.session) === JSON.stringify(next)) {
      errors.content = '內容跟原本一樣。營業時間沒變的話，請回場地管理頁用「確認資料仍正確」。';
    } else {
      // 新時段的期間：從某天起改＝[生效日, 原本的結束日)；更正＝原本的期間（生效日有錯時先不比）
      const period: Period | null =
        mode === 'correct'
          ? { from: original.validFrom, until: original.validUntil }
          : effectiveFrom
            ? { from: effectiveFrom, until: original.validUntil }
            : null;
      const key = recurrenceKey(next.recurrence);
      const clash =
        period !== null &&
        (opts.existing ?? []).some(
          (s) =>
            s.id !== original.id &&
            canEditSession(s, now) &&
            periodsOverlap(period, { from: s.validFrom, until: s.validUntil }) &&
            s.sessionType === next.session_type &&
            recurrenceKey(s.recurrence) === key &&
            s.opensAt === next.opens_at &&
            s.closesAt === next.closes_at,
        );
      if (clash) {
        errors.content =
          '這個場地已經有另一個一樣的時段（類型、營業日、時間都相同），期間會重疊。請改那一個時段，或把這一個結束。';
      }
    }
  }

  if (!mode || !confirm.ok || Object.keys(errors).length > 0) return { ok: false, errors };
  if (mode === 'end') {
    return {
      ok: true,
      request: {
        sessionId: original.id,
        version: original.version,
        mode,
        effectiveFrom,
        session: null,
        method: confirm.method,
        evidenceUrl: confirm.evidenceUrl,
      },
    };
  }
  if (!content?.ok) return { ok: false, errors };
  return {
    ok: true,
    request: {
      sessionId: original.id,
      version: original.version,
      mode,
      // 只有從某天起改會解析生效日；更正一定是 null（藏起來的日期欄不會被送出）
      effectiveFrom: mode === 'change' ? effectiveFrom : null,
      session: content.session,
      method: confirm.method,
      evidenceUrl: confirm.evidenceUrl,
    },
  };
}

export interface DateShortcut {
  label: string;
  value: string;
}

/**
 * 日期的快速選項，只列這個時段能用的日期（按了只會得到錯誤訊息的不給按）：
 * - 從某天起改：今天、下個月 1 日（要晚於開始日、在結束之前）。
 * - 結束營業的最後一天：昨天（打電話才知道已經不開了）、今天、這個月最後一天（不能早於開始日、要比原本的最後一天早）。
 */
export function replaceDateShortcuts(
  mode: 'change' | 'end',
  session: Pick<VenueSession, 'validFrom' | 'validUntil'>,
  now: Date,
): DateShortcut[] {
  const today = taipeiToday(now);
  if (mode === 'change') {
    return [
      { label: '今天', value: today },
      { label: '下個月 1 日', value: firstOfNextMonth(today) },
    ].filter(
      (s) =>
        (session.validFrom === null || s.value > session.validFrom) &&
        (session.validUntil === null || s.value < session.validUntil),
    );
  }
  const options = [
    { label: '昨天', value: addDays(today, -1) },
    { label: '今天', value: today },
    { label: '這個月最後一天', value: lastOfMonth(today) },
  ];
  // 今天就是月底：兩個選項是同一天，只留「今天」
  return options
    .filter((s, i) => options.findIndex((o) => o.value === s.value) === i)
    .filter(
      (s) =>
        (session.validFrom === null || s.value >= session.validFrom) &&
        (session.validUntil === null || addDays(s.value, 1) < session.validUntil),
    );
}

/** admin_replace_session 的回傳（顯示「已修改」「已結束」用） */
export interface ReplacedSession extends AddedSession {
  /** 'YYYY-MM-DD'；沒有開始日是 null */
  validFrom: string | null;
  /** 'YYYY-MM-DD'（不含）；沒有結束日是 null。結束營業＝不再營業的第一天 */
  validUntil: string | null;
  mode: SessionReplaceMode;
  /** 被取代的時段；結束營業是 null（回傳的就是結束的這個時段） */
  replacedId: string | null;
  /** 原本的時段到哪天為止（不含）；只有從某天起改有 */
  replacedUntil: string | null;
}

export class ReplacedSessionFormatError extends Error {
  constructor() {
    super('修改營業時段的回傳格式不對');
    this.name = 'ReplacedSessionFormatError';
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** null → null；'YYYY-MM-DD' → 字串；其他 → undefined（格式錯） */
const optDate = (v: unknown): string | null | undefined =>
  v === null ? null : typeof v === 'string' && DATE_RE.test(v) ? v : undefined;
const MODES: Readonly<Record<SessionReplaceMode, true>> = { change: true, correct: true, end: true };

export function parseReplacedSession(raw: unknown): ReplacedSession {
  if (!raw || typeof raw !== 'object') throw new ReplacedSessionFormatError();
  const r = raw as Record<string, unknown>;
  const validFrom = optDate(r.valid_from);
  const validUntil = optDate(r.valid_until);
  const replacedUntil = optDate(r.replaced_until);
  const mode = typeof r.mode === 'string' && Object.prototype.hasOwnProperty.call(MODES, r.mode) ? (r.mode as SessionReplaceMode) : null;
  const replacedId = r.replaced_id === null ? null : typeof r.replaced_id === 'string' && UUID_RE.test(r.replaced_id) ? r.replaced_id : undefined;
  if (
    validFrom === undefined ||
    validUntil === undefined ||
    replacedUntil === undefined ||
    replacedId === undefined ||
    mode === null ||
    // 結束營業回傳的是結束的這個時段：沒有被取代的時段、一定有結束日；其他兩種一定有被取代的時段
    (mode === 'end' ? replacedId !== null || validUntil === null : replacedId === null) ||
    // 從某天起改一定有原本時段的結束日與新時段的開始日；其他兩種沒有原本時段的結束日
    (mode === 'change' ? replacedUntil === null || validFrom === null : replacedUntil !== null)
  ) {
    throw new ReplacedSessionFormatError();
  }
  let base: AddedSession;
  try {
    // 其他欄位與新增營業時段的回傳相同
    base = parseAddedSession(r);
  } catch {
    throw new ReplacedSessionFormatError();
  }
  return { ...base, validFrom, validUntil, mode, replacedId, replacedUntil };
}

/** 成功畫面的說明：原本的時段怎麼了、新內容適用到哪天、攤販會看到什麼 */
export function replaceSessionOutcomeLines(r: ReplacedSession, now: Date): string[] {
  const today = taipeiToday(now);
  if (r.mode === 'end' && r.validUntil) {
    const last = formatDate(addDays(r.validUntil, -1));
    return r.validUntil <= today
      ? [`最後一天營業：${last}。`, '場地頁已經不再列出這個時段（修改紀錄裡查得到）。']
      : [`最後一天營業：${last}。`, `在那之前場地頁會註明「到 ${last} 為止」，過了那一天就不再列出。`];
  }
  const period = formatDateRange(r.validFrom, r.validUntil) ?? '沒有限定期間';
  if (r.mode === 'change' && r.replacedUntil && r.validFrom) {
    const lines = [
      `原本的時段到 ${formatDate(addDays(r.replacedUntil, -1))} 為止，留著當紀錄。`,
      `新的時段：${period}。`,
    ];
    if (r.validFrom > today) {
      lines.push(`在那之前場地頁還是原本的時段，並先預告新的時段「自 ${formatDate(r.validFrom)} 起」。`);
    }
    return lines;
  }
  return ['原本填錯的內容已經換掉，場地頁不會再出現（修改紀錄裡查得到）。', `期間不變：${period}。`];
}
