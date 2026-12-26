/**
 * App「休市」管理（APP_SPEC §4.10「休市」；場地頁的「近期休市」見 §4.4 與 src/lib/closures.ts）：
 * 新增休市的表單、檢查、送出內容、預覽與提醒，場地管理頁的休市清單、「取消這段休市」的確認對話框與結果（純函式）。
 *
 * 規則與伺服器 public.admin_add_closure／admin_delete_closure（migration 20261204000009）相同：先在手機上擋下，
 * 讓創辦人當場看到哪一格要改；伺服器仍會再檢查一次（App 的檢查只是方便，不是安全邊界）。
 * - 日期是寬鬆輸入（民國年、沒寫年份、「（三）」都可以，src/lib/dateInput.ts），送出一律 'YYYY-MM-DD'。
 *   最後一天沒寫年份時取「第一天當天或之後」最近的那一天（parseLastDayInput）：12/30–1/3 跨年、3/1–8/31 長期整修
 *   照離今天最近去猜會猜成去年，變成「最後一天早於第一天」。
 * - 最後一天含當天，只休一天就填同一天。不知道哪天恢復要明確選「恢復日期未定」（送 last_day: null）；
 *   最後一天空白不當成未定：漏填變成一直休市，場地頁每天都說「今天休市」，攤販就不去了。
 * - 已經過了（最後一天早於今天）不收、第一天在一年以後不收（多半是年份打錯）、一段超過 366 天不收
 *   （場地長期不開請用「下架」→「暫停營業」）。已經開始的休市可以登（颱風當天才知道、整修已經開始）。
 * - 和同一場地還沒結束的休市重疊：手機上先用管理頁讀到的清單擋（伺服器也擋，PT409）；已經結束的不比
 *   （場地頁不列、也不能取消）。前後相接（1/5 是最後一天、1/6 開始）不算重疊。
 * - 原因必選、不預設；公開說明選填，去頭尾空白後最多 200 字（Unicode 字元，與伺服器 trim_ws＋char_length 相同）。
 * - 確認方式：電話／現場／官方公告（附 https 網址），伺服器建成這段休市的資料來源（場地頁「資料來源」區）。
 * - 休市建好就不能改：要改日期＝取消再新增（沒有修改的 RPC，同一個 id 永遠是同一段內容，取消不帶版本號）。
 * - 場地管理頁列出所有還沒結束的休市，含 60 天以後才會在場地頁出現的（寫出哪天起列出），每段可以取消。
 *   寫入包登的整年休市日一個場地有三十幾段：先列前幾段、其餘按「顯示全部」（managedClosureList）。
 */
import { CLOSURE_REASONS } from '@/constants/kinds';
import { charCount, evidenceUrlError, type ConfirmMethod } from '@/lib/adminVenue';
import {
  CLOSURE_WINDOW_DAYS,
  closureLine,
  compareClosurePeriods,
  isClosureInWindow,
  sharedClosureNote,
  type ClosureLine,
} from '@/lib/closures';
import { YEAR_MAX, dateParseHint, parseDateInput, type DateParse } from '@/lib/dateInput';
import { addDays, diffDays, formatDate, isDateOnly, periodsOverlap, type Period } from '@/lib/datetime';
import { hasMobileNumber } from '@/lib/recruitmentInput';
import type { ClosureReason, VenueClosure } from '@/types/domain';

/** 與伺服器 admin_add_closure 相同的上限 */
export const CLOSURE_LIMITS = {
  /** 公開說明（去頭尾空白後的字數） */
  note: 200,
  /** 第一天最晚幾天後（再晚多半是年份打錯） */
  firstDayAhead: 365,
  /** 一段最長幾天（恢復日期未定的從第一天算到今天） */
  maxDays: 366,
} as const;

/** 最後一天怎麼填：寫日期，或明確選「恢復日期未定」 */
export type ClosureEndMode = 'last_day' | 'open_ended';

export const CLOSURE_END_MODES: readonly { value: ClosureEndMode; label: string; hint: string }[] = [
  { value: 'last_day', label: '寫最後一天', hint: '知道哪天恢復營業；只休一天就填同一天' },
  { value: 'open_ended', label: '恢復日期未定', hint: '整修、災後還不知道哪天恢復' },
];

/** 原因選項的順序（最常用的在前）；選項上的字是短的，場地頁寫的是 CLOSURE_REASONS 的「春節休市」 */
export const CLOSURE_REASON_CHOICES: readonly { value: ClosureReason; label: string; hint: string }[] = [
  { value: 'lunar_new_year', label: '春節', hint: `場地頁寫「${CLOSURE_REASONS.lunar_new_year.label}」` },
  { value: 'typhoon', label: '颱風', hint: `場地頁寫「${CLOSURE_REASONS.typhoon.label}」` },
  { value: 'renovation', label: '整修', hint: `場地頁寫「${CLOSURE_REASONS.renovation.label}」` },
  { value: 'festival', label: '節慶', hint: `場地頁寫「${CLOSURE_REASONS.festival.label}」` },
  { value: 'other', label: '其他', hint: `場地頁只寫「${CLOSURE_REASONS.other.label}」，原因請寫在公開說明` },
];

export interface ClosureForm {
  /** 使用者打的字（送出前才解析）：休市第一天 */
  firstDay: string;
  endMode: ClosureEndMode;
  /** 最後一天（含當天）；選「恢復日期未定」時不用 */
  lastDay: string;
  /** 不預設：一定要選 */
  reason: ClosureReason | null;
  /** 公開說明（場地頁休市日期下面那一行，純文字） */
  note: string;
  method: ConfirmMethod | null;
  evidenceUrl: string;
}

export function emptyClosureForm(): ClosureForm {
  return { firstDay: '', endMode: 'last_day', lastDay: '', reason: null, note: '', method: null, evidenceUrl: '' };
}

/** 'YYYY-MM-DD' 而且這一天存在（2027-02-30 不算） */
function isRealDate(v: unknown): v is string {
  return typeof v === 'string' && isDateOnly(v) && addDays(v, 0) === v;
}

/**
 * 最後一天：沒寫年份時取「第一天當天或之後」最近的那一天（第一天那年或隔年）；寫了年份、第一天還看不懂、
 * 或那兩年都沒有這一天（2/29）時，照一般規則（離今天最近，parseDateInput）。
 */
export function parseLastDayInput(raw: string, firstDay: string | null, today: string): DateParse {
  const p = parseDateInput(raw, today);
  if (!p.ok || !p.value || !p.yearInferred || !firstDay) return p;
  const monthDay = p.value.slice(5);
  const firstYear = Number(firstDay.slice(0, 4));
  for (const year of [firstYear, firstYear + 1]) {
    const candidate = `${year}-${monthDay}`;
    if (year <= YEAR_MAX && isRealDate(candidate) && candidate >= firstDay) {
      return { ok: true, value: candidate, yearInferred: true };
    }
  }
  return p;
}

function parseFirst(form: ClosureForm, today: string): DateParse {
  return parseDateInput(form.firstDay, today);
}

function parseLast(form: ClosureForm, first: DateParse, today: string): DateParse {
  return parseLastDayInput(form.lastDay, first.ok ? first.value : null, today);
}

/** 兩個日期格底下的說明（整理後的完整日期；沒寫年份時說明當成哪一年） */
export function closureDateHints(form: ClosureForm, today: string): { firstDay: string | null; lastDay: string | null } {
  const first = parseFirst(form, today);
  return { firstDay: dateParseHint(first), lastDay: dateParseHint(parseLast(form, first, today)) };
}

/** 一段休市（第一天、最後一天或 null＝恢復日期未定）→ 期間 [from, until)，與資料庫的 daterange 相同 */
function periodOf(first: string, last: string | null): Period {
  return { from: first, until: last === null ? null : addDays(last, 1) };
}

/** 已經結束（場地頁不列、不能取消，留著當紀錄） */
function isEnded(c: Period, today: string): boolean {
  return c.until !== null && c.until <= today;
}

/** 今天在這段休市裡（場地頁標「今天休市」） */
function isCurrent(c: Period, today: string): boolean {
  return (c.from === null || c.from <= today) && (c.until === null || today < c.until);
}

/** 場地頁還沒列出時，從哪天起列出（只列今天起 60 天內的休市）；已經列出或已經結束是 null */
function listedFromOf(c: Period, today: string): string | null {
  if (c.from === null || isEnded(c, today) || isClosureInWindow(c, today)) return null;
  return addDays(c.from, -(CLOSURE_WINDOW_DAYS - 1));
}

/** 日期本身的問題，順序與伺服器相同；沒問題回傳 null */
function periodProblem(
  first: string,
  last: string | null,
  today: string,
): { field: 'firstDay' | 'lastDay'; message: string } | null {
  if (last !== null && last < first) {
    return { field: 'lastDay', message: '最後一天不能早於第一天（只休一天就填同一天）。' };
  }
  if (last !== null && last < today) {
    return { field: 'lastDay', message: `這段休市已經過了（最後一天是 ${formatDate(last)}），不用登錄；請確認年份。` };
  }
  if (first > addDays(today, CLOSURE_LIMITS.firstDayAhead)) {
    return { field: 'firstDay', message: `休市第一天（${formatDate(first)}）在一年以後，請確認年份。` };
  }
  if (diffDays(first, last ?? today) + 1 > CLOSURE_LIMITS.maxDays) {
    return {
      field: last !== null ? 'lastDay' : 'firstDay',
      message: '休市超過一年：場地長期不開，請用「下架」→「暫停營業」。',
    };
  }
  return null;
}

/**
 * 和同一場地還沒結束的休市重疊的第一段（依期間排序，與伺服器 order by during 相同）；沒有重疊回傳 null。
 * 已經結束的不比：不顯示、也不能取消，比了會卡住「從昨天開始、還在休」的新增。
 */
export function findOverlappingClosure(
  existing: readonly VenueClosure[],
  period: Period,
  today: string,
): VenueClosure | null {
  return (
    existing
      .filter((c) => !isEnded(c, today) && periodsOverlap(c, period))
      .sort(compareClosurePeriods)[0] ?? null
  );
}

export type ClosureField = 'firstDay' | 'lastDay' | 'reason' | 'note' | 'method' | 'evidenceUrl' | 'overlap';
export type ClosureErrors = Partial<Record<ClosureField, string>>;

/** 送給 admin_add_closure 的 p_closure：四個鍵都一定送（last_day: null＝恢復日期未定） */
export interface ClosurePayload {
  first_day: string;
  last_day: string | null;
  reason: ClosureReason;
  note: string | null;
}

export interface AddClosureRequest {
  venueId: string;
  closure: ClosurePayload;
  method: ConfirmMethod;
  /** 只有官方公告送網址，其他送 null（參數一定送，PostgREST 才找得到函式） */
  evidenceUrl: string | null;
}

export type ClosureValidation = { ok: true; request: AddClosureRequest } | { ok: false; errors: ClosureErrors };

/** 幾個地方要改（重疊算一個） */
export function countClosureErrors(errors: ClosureErrors): number {
  return Object.keys(errors).length;
}

/**
 * 新增休市的檢查與送出內容。existing：場地管理頁讀到的休市（最新的那一份；別人剛新增的也算），
 * today：台灣今天 'YYYY-MM-DD'。
 */
export function validateClosureForm(
  venueId: string,
  form: ClosureForm,
  existing: readonly VenueClosure[],
  today: string,
): ClosureValidation {
  const errors: ClosureErrors = {};

  const first = parseFirst(form, today);
  const firstDay = first.ok ? first.value : null;
  if (!first.ok) errors.firstDay = first.error;
  else if (!firstDay) errors.firstDay = '請填休市第一天。';

  let lastDay: string | null = null;
  let lastOk = form.endMode === 'open_ended';
  if (form.endMode === 'last_day') {
    const last = parseLast(form, first, today);
    if (!last.ok) errors.lastDay = last.error;
    else if (!last.value) {
      errors.lastDay = '請填最後一天（只休一天就填同一天）；不知道哪天恢復，請選「恢復日期未定」。';
    } else {
      lastDay = last.value;
      lastOk = true;
    }
  }

  if (firstDay && lastOk) {
    const problem = periodProblem(firstDay, lastDay, today);
    if (problem) {
      errors[problem.field] = problem.message;
    } else {
      const conflict = findOverlappingClosure(existing, periodOf(firstDay, lastDay), today);
      if (conflict) {
        errors.overlap =
          `和已經登錄的休市重疊：${closureLine(conflict, today).text}。` +
          '要改日期，請先回場地管理頁取消那一段再新增。';
      }
    }
  }

  if (!form.reason) errors.reason = '請選休市原因。';

  const note = form.note.trim();
  const noteLength = charCount(note);
  if (noteLength > CLOSURE_LIMITS.note) {
    errors.note = `公開說明最多 ${CLOSURE_LIMITS.note} 字（現在 ${noteLength} 字）。`;
  }

  if (!form.method) errors.method = '請選這筆資料是怎麼確認的。';
  else if (form.method === 'official_notice') {
    const urlError = evidenceUrlError(form.evidenceUrl);
    if (urlError) errors.evidenceUrl = urlError;
  }

  if (countClosureErrors(errors) > 0 || !firstDay || !form.reason || !form.method) return { ok: false, errors };
  return {
    ok: true,
    request: {
      venueId,
      closure: { first_day: firstDay, last_day: lastDay, reason: form.reason, note: note || null },
      method: form.method,
      evidenceUrl: form.method === 'official_notice' ? form.evidenceUrl.trim() : null,
    },
  };
}

/** 日期看得懂、沒有日期問題時的期間；否則 null（預覽與提醒只看得懂的才判斷） */
function understoodPeriod(form: ClosureForm, today: string): Period | null {
  const first = parseFirst(form, today);
  if (!first.ok || !first.value) return null;
  let last: string | null = null;
  if (form.endMode === 'last_day') {
    const p = parseLast(form, first, today);
    if (!p.ok || !p.value) return null;
    last = p.value;
  }
  if (periodProblem(first.value, last, today)) return null;
  return periodOf(first.value, last);
}

/** 預覽：場地頁會怎麼寫（日期看得懂、選了原因才有） */
export function closurePreview(form: ClosureForm, today: string): ClosureLine | null {
  const period = understoodPeriod(form, today);
  if (!period || !form.reason) return null;
  return closureLine({ id: 'preview', ...period, reason: form.reason, note: form.note }, today);
}

/** 場地頁從哪天起才列出的說明 */
function listedFromText(listedFrom: string): string {
  return `場地頁從 ${formatDate(listedFrom)} 起才會列出這段休市（只列今天起 ${CLOSURE_WINDOW_DAYS} 天內的休市）。`;
}

const OPEN_ENDED_NOTE = '恢復日期未定：場地頁會一直寫休市，直到你回來取消這一段；知道哪天恢復時，取消這段、再新增一段有最後一天的。';

/** 送出前的提醒（不擋送出）：今天就在休市、60 天以後才列出、恢復日期未定、公開說明有手機號碼 */
export function closureWarnings(form: ClosureForm, today: string): string[] {
  const warnings: string[] = [];
  const period = understoodPeriod(form, today);
  if (period) {
    if (isCurrent(period, today)) warnings.push('今天就在休市期間：場地頁會標「今天休市」，不標「營業中」。');
    const listedFrom = listedFromOf(period, today);
    if (listedFrom) warnings.push(listedFromText(listedFrom));
    if (period.until === null) warnings.push(OPEN_ENDED_NOTE);
  }
  if (hasMobileNumber(form.note)) {
    warnings.push('公開說明裡有手機號碼：請確認是管理或主辦單位公開的電話（不能放個人攤商的電話）。');
  }
  return warnings;
}

// ---------------------------------------------------------------------------
// 場地管理頁的休市清單與取消
// ---------------------------------------------------------------------------

export interface ManagedClosureRow {
  id: string;
  /** 與場地頁相同的寫法 */
  line: ClosureLine;
  /** 今天在休市期間（場地頁標「今天休市」） */
  current: boolean;
  /** 場地頁還沒列出：說明從哪天起列出；已經列出是 null */
  listedFromText: string | null;
  /** 「取消這段休市」按鈕的 VoiceOver 名稱（念出是哪一段） */
  cancelLabel: string;
}

/** 場地管理頁的休市：所有還沒結束的（含 60 天以後才列出的），依期間排序 */
export function managedClosureRows(closures: readonly VenueClosure[] | undefined, today: string): ManagedClosureRow[] {
  return (closures ?? [])
    .filter((c) => !isEnded(c, today))
    .sort(compareClosurePeriods)
    .map((c) => {
      const line = closureLine(c, today);
      const listedFrom = listedFromOf(c, today);
      return {
        id: c.id,
        line,
        current: isCurrent(c, today),
        listedFromText: listedFrom ? listedFromText(listedFrom) : null,
        cancelLabel: cancelLabelOf(line.accessibilityLabel),
      };
    });
}

/** 以畫面上的字開頭：語音控制說「點 取消這段休市」才點得到（WCAG 2.5.3） */
function cancelLabelOf(spoken: string): string {
  return `取消這段休市：${spoken}`;
}

/** 場地管理頁先列幾段休市（和搜尋結果每組先列的筆數相同），其餘按「顯示全部」 */
export const MANAGED_CLOSURES_COLLAPSED = 5;

export interface ManagedClosureList {
  /** 現在要畫的：收合時只有最近的幾段 */
  rows: ManagedClosureRow[];
  /** 還沒結束的總共幾段（含收起來的） */
  total: number;
  /** 每一段的說明都一樣（兩段以上）時只在最後寫一次；不一樣是 null，各段自己寫 */
  sharedNote: string | null;
  /** 「顯示全部 31 段」「只顯示前 5 段」；段數不多、不用收合是 null */
  toggleLabel: string | null;
}

/**
 * 休市卡片要畫的內容。每段都有一顆「取消這段休市」，三十幾段全部攤開要捲四、五個螢幕才看得到下面的攤位費與招商。
 * 說明是不是都一樣看全部的段數，不是只看畫出來的：不然按「顯示全部」時，那句說明會從最後面跳回每一段。
 */
export function managedClosureList(
  closures: readonly VenueClosure[] | undefined,
  today: string,
  expanded: boolean,
): ManagedClosureList {
  const listed = managedClosureRows(closures, today);
  const sharedNote = sharedClosureNote(listed.map((r) => r.line));
  // 取消按鈕也不跟著念那句說明：念出日期與原因就知道是哪一段（同一個場地的休市不會重疊）
  const all = sharedNote === null ? listed : listed.map((r) => ({ ...r, cancelLabel: cancelLabelOf(r.line.spoken) }));
  const canCollapse = all.length > MANAGED_CLOSURES_COLLAPSED;
  return {
    rows: canCollapse && !expanded ? all.slice(0, MANAGED_CLOSURES_COLLAPSED) : all,
    total: all.length,
    sharedNote,
    toggleLabel: !canCollapse ? null : expanded ? `只顯示前 ${MANAGED_CLOSURES_COLLAPSED} 段` : `顯示全部 ${all.length} 段`,
  };
}

/** 「取消這段休市」的確認對話框（紅字按鈕；關掉的按鈕叫「返回」，不和「取消休市」混在一起） */
export interface CancelClosureConfirmCopy {
  title: string;
  message: string;
  confirmLabel: string;
  dismissLabel: string;
}

export function cancelClosureConfirmCopy(row: ManagedClosureRow, venueName: string): CancelClosureConfirmCopy {
  return {
    title: '取消這段休市？',
    message:
      `「${venueName}」的「${row.line.text}」會從場地頁拿掉` +
      (row.current ? '，場地頁今天就不再標「今天休市」' : '') +
      '。App 裡不能復原：要再登錄，請重新新增一段。',
    confirmLabel: '取消休市',
    dismissLabel: '返回',
  };
}

// ---------------------------------------------------------------------------
// 回傳解析與結果文字
// ---------------------------------------------------------------------------

/** admin_add_closure 的回傳（伺服器實際存的值） */
export interface AddedClosure {
  id: string;
  venueId: string;
  firstDay: string;
  /** null＝恢復日期未定 */
  lastDay: string | null;
  reason: ClosureReason;
  note: string | null;
  sourceId: string;
  createdAt: string;
}

/** admin_delete_closure 的回傳（刪掉的那一段；直接寫進資料庫的舊資料可能沒有開始日） */
export interface DeletedClosure {
  id: string;
  venueId: string;
  firstDay: string | null;
  lastDay: string | null;
  reason: ClosureReason;
  note: string | null;
}

export class ClosureResultFormatError extends Error {
  constructor() {
    super('休市的回傳格式不對');
    this.name = 'ClosureResultFormatError';
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v);
const isReason = (v: unknown): v is ClosureReason =>
  typeof v === 'string' && Object.prototype.hasOwnProperty.call(CLOSURE_REASONS, v);
const optDate = (v: unknown): string | null | undefined => (v === null ? null : isRealDate(v) ? v : undefined);

function asObject(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ClosureResultFormatError();
  return raw as Record<string, unknown>;
}

export function parseAddedClosure(raw: unknown): AddedClosure {
  const r = asObject(raw);
  const lastDay = optDate(r.last_day);
  // 伺服器存的是去掉頭尾空白的字，空的存 null
  const note = r.note === null ? null : typeof r.note === 'string' && r.note.trim() !== '' ? r.note : undefined;
  if (
    !isUuid(r.id) ||
    !isUuid(r.venue_id) ||
    !isRealDate(r.first_day) ||
    lastDay === undefined ||
    (lastDay !== null && lastDay < r.first_day) ||
    !isReason(r.reason) ||
    note === undefined ||
    !isUuid(r.source_id) ||
    typeof r.created_at !== 'string' ||
    Number.isNaN(Date.parse(r.created_at))
  ) {
    throw new ClosureResultFormatError();
  }
  return {
    id: r.id,
    venueId: r.venue_id,
    firstDay: r.first_day,
    lastDay,
    reason: r.reason,
    note,
    sourceId: r.source_id,
    createdAt: r.created_at,
  };
}

export function parseDeletedClosure(raw: unknown): DeletedClosure {
  const r = asObject(raw);
  const firstDay = optDate(r.first_day);
  const lastDay = optDate(r.last_day);
  const note = r.note === null ? null : typeof r.note === 'string' ? r.note : undefined;
  if (
    !isUuid(r.id) ||
    !isUuid(r.venue_id) ||
    firstDay === undefined ||
    lastDay === undefined ||
    (firstDay !== null && lastDay !== null && lastDay < firstDay) ||
    !isReason(r.reason) ||
    note === undefined
  ) {
    throw new ClosureResultFormatError();
  }
  return { id: r.id, venueId: r.venue_id, firstDay, lastDay, reason: r.reason, note };
}

function closureOfResult(r: AddedClosure | DeletedClosure): VenueClosure {
  return { id: r.id, from: r.firstDay, until: r.lastDay === null ? null : addDays(r.lastDay, 1), reason: r.reason, note: r.note };
}

export interface AddedClosureDone {
  venueId: string;
  /** 伺服器實際存的內容，用場地頁的寫法 */
  line: ClosureLine;
  lines: string[];
}

/** 新增成功的畫面：用伺服器存下來的內容（整理過的日期、去掉空白的說明），不是表單上打的字 */
export function addedClosureDone(r: AddedClosure, today: string): AddedClosureDone {
  const c = closureOfResult(r);
  const lines: string[] = [];
  if (isCurrent(c, today)) lines.push('今天就在休市期間：場地頁標「今天休市」，不標「營業中」。');
  const listedFrom = listedFromOf(c, today);
  lines.push(listedFrom ? listedFromText(listedFrom) : '場地頁的營業時段下面會列出這段休市（重新整理後就看得到）。');
  if (r.lastDay === null) lines.push(OPEN_ENDED_NOTE);
  return { venueId: r.venueId, line: closureLine(c, today), lines };
}

/** 取消成功後場地管理頁的說明（用伺服器回傳的那一段，不是畫面上的舊資料） */
export function deletedClosureNotice(r: DeletedClosure, today: string): string {
  return `已取消「${closureLine(closureOfResult(r), today).text}」：場地頁不會再顯示這段休市。`;
}
