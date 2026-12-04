/**
 * App「招商資訊」表單（新增、更新共用）：欄位、檢查規則、送出內容、預覽、提醒與回傳解析（純函式）。
 *
 * 規則與伺服器 private.parse_recruitment_input（migration 20261203000005）相同，先在手機上擋下，
 * 讓創辦人當場看到哪一欄要改；伺服器仍會再檢查一次（App 的檢查只是方便，不是安全邊界）。
 * - 報名期間是「開始日、結束日（含當天）」兩格；截止時間只填幾點，日期就是報名結束日。
 *   伺服器要求截止那天落在報名期間內：公告的「12/30 17:00 截止」＝結束日 12/30＋17:00，
 *   公開頁就不會同時出現兩個不同的截止日。
 * - 結果公告要日期＋幾點（資料庫是 timestamptz）：公告只寫日期就先空白，不編一個時間。
 * - 常態招商沒有截止：填了結束日或截止時間就擋下（「實際狀態」只會把招商中變成已截止，
 *   常態招商過了截止日還是會顯示「常態招商」）。
 * - 更新是「整筆取代」：表單從現有內容帶入每一格，清空就是刪掉那一格；確認方式每次都要重選
 *   （每次確認都建一筆新的來源，確認時間＝送出那一刻）。內容沒改直接送出＝重新確認。
 * - 同一場地已有內容完全一樣的招商：手機上先擋（伺服器也會擋，PT409；網路斷線重送不會存兩筆）。
 * - 聯絡說明只寫主辦或管理單位的聯絡方式（CLAUDE.md §8：不存自然人攤商的電話／LINE）；
 *   寫了手機號碼會提醒確認。
 * - 可信度、確認時間、來源、場地、版本不在表單裡：由伺服器決定。
 */
import { charCount, evidenceUrlError, isSafeHttpsUrl, type ConfirmMethod } from '@/lib/adminVenue';
import {
  dateParseHint,
  parseClockInput,
  parseDateInput,
  taipeiDateTimeIso,
  type ClockParse,
  type DateParse,
} from '@/lib/dateInput';
import { addDays, diffDays, isDateOnly, taipeiToday, toTaipei } from '@/lib/datetime';
import { toHalfWidth } from '@/lib/halfWidth';
import { effectiveRecruitmentStatus } from '@/lib/recruitment';
import type {
  ApplyMethod,
  Recruitment,
  RecruitmentStatus,
  SelectionMethod,
  VerificationLevel,
} from '@/types/domain';

export interface RecruitmentForm {
  status: RecruitmentStatus | null;
  /** 使用者打的字（送出前才解析）：報名開始日 */
  applyStart: string;
  /** 報名結束日（含當天）；截止時間的日期也是這一天 */
  applyEnd: string;
  /** 截止時間（結束日的幾點）；空白＝結束日整天都能報名 */
  deadlineTime: string;
  resultDate: string;
  resultTime: string;
  applyMethod: ApplyMethod | null;
  applyUrl: string;
  selection: SelectionMethod | null;
  quota: string;
  goodsRestrictions: string;
  foodSafetyReq: string;
  /** 一行一項 */
  requiredDocuments: string;
  contactNote: string;
  method: ConfirmMethod | null;
  evidenceUrl: string;
}

/** 與 private.parse_recruitment_input 相同的上限 */
export const RECRUITMENT_LIMITS = { text: 500, documents: 20, document: 100, quotaMin: 1, quotaMax: 10_000 } as const;

/** 招商狀態的選項順序（最常用的在前） */
export const RECRUITMENT_STATUS_ORDER: readonly RecruitmentStatus[] = [
  'open',
  'always_open',
  'not_announced',
  'full',
  'closed',
];
export const APPLY_METHOD_ORDER: readonly ApplyMethod[] = ['online_form', 'onsite', 'phone', 'email', 'line', 'other'];
export const SELECTION_ORDER: readonly SelectionMethod[] = ['first_come', 'lottery', 'review', 'tender', 'invitation'];

export function emptyRecruitmentForm(): RecruitmentForm {
  return {
    status: null,
    applyStart: '',
    applyEnd: '',
    deadlineTime: '',
    resultDate: '',
    resultTime: '',
    applyMethod: null,
    applyUrl: '',
    selection: null,
    quota: '',
    goodsRestrictions: '',
    foodSafetyReq: '',
    requiredDocuments: '',
    contactNote: '',
    method: null,
    evidenceUrl: '',
  };
}

/** 'YYYY-MM-DD' → 表單裡顯示的 '2026/12/30'（parseDateInput 讀得回來） */
const toFormDate = (date: string) => date.replace(/-/g, '/');

/**
 * 「更新這筆」：從現有的招商帶入表單。回傳的 notes 說明帶入時改了什麼（舊資料表單放不下的寫法），
 * 送出前要讓人看到，不默默改資料。
 */
export function recruitmentFormFrom(r: Recruitment): { form: RecruitmentForm; notes: string[] } {
  const notes: string[] = [];
  const form = emptyRecruitmentForm();
  form.status = r.status;
  if (isDateOnly(r.applyFrom)) form.applyStart = toFormDate(r.applyFrom);
  const windowEnd = isDateOnly(r.applyUntil) ? addDays(r.applyUntil, -1) : null;
  if (windowEnd) form.applyEnd = toFormDate(windowEnd);
  const deadline = r.deadlineAt ? toTaipei(r.deadlineAt) : null;
  if (deadline) {
    // 表單的截止日＝報名結束日；舊資料兩個不一樣時以截止時間為準（比較精確），並說出來
    if (windowEnd === null) {
      notes.push(`原本沒有報名結束日：表單把截止那天（${toFormDate(deadline.date)}）當成報名結束日。`);
    } else if (windowEnd !== deadline.date) {
      notes.push(
        `原本的截止日（${toFormDate(deadline.date)}）和報名期間最後一天（${toFormDate(windowEnd)}）不一樣：表單以截止日為準。`,
      );
    }
    form.applyEnd = toFormDate(deadline.date);
    form.deadlineTime = deadline.time;
  }
  const result = r.resultAnnounceAt ? toTaipei(r.resultAnnounceAt) : null;
  if (result) {
    form.resultDate = toFormDate(result.date);
    form.resultTime = result.time;
  }
  form.applyMethod = r.applyMethod;
  form.applyUrl = r.applyUrl ?? '';
  form.selection = r.selection;
  form.quota = r.quota != null ? String(r.quota) : '';
  form.goodsRestrictions = r.goodsRestrictions ?? '';
  form.foodSafetyReq = r.foodSafetyReq ?? '';
  form.requiredDocuments = r.requiredDocuments.join('\n');
  form.contactNote = r.contactNote ?? '';
  return { form, notes };
}

export type QuotaParse = { ok: true; value: number | null } | { ok: false; error: string };

/** 名額（攤數）：空白＝沒有填。接受：30、３０、30攤、30 個、1,000；只收 1–10000 的整數 */
export function parseQuotaInput(raw: string): QuotaParse {
  const s = toHalfWidth(raw)
    .trim()
    .replace(/\s*(?:攤位|攤|個|位|名)$/, '')
    .replace(/[,\s]/g, '');
  if (!s) return raw.trim() ? { ok: false, error: '看不懂，請只填數字（例：30）' } : { ok: true, value: null };
  if (!/^\d+$/.test(s)) return { ok: false, error: '看不懂，請只填數字（例：30）' };
  const n = Number(s);
  if (n < RECRUITMENT_LIMITS.quotaMin || n > RECRUITMENT_LIMITS.quotaMax) {
    return { ok: false, error: '名額要在 1–10000 之間' };
  }
  return { ok: true, value: n };
}

// 換行：iOS 貼上的文字可能帶 \r\n、Unicode 行分隔字元（從網頁複製）；伺服器把這些當「一項裡有換行」擋下
// （別名與簡介 adminVenueAbout.ts 也用這兩個：同一套「哪些算換行、哪些換成空白」）
export const LINE_BREAK_RE = /\r\n|[\n\r\u2028\u2029]/;
/** 一行裡的其他控制字元（從 PDF、Word 複製常帶 tab）換成空白；伺服器不收控制字元（逐字檢查，不用正規表示式比對控制字元） */
export function controlsToSpace(s: string): string {
  let out = '';
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    out += c < 0x20 || (c >= 0x7f && c <= 0x9f) ? ' ' : ch;
  }
  return out;
}
// 開頭的項目符號：「1.」「1、」「(1)」「一、」「・」「-」；「1.5吋照片」的 1. 後面接數字，不是項目符號
const BULLET_RE = /^(?:[0-9０-９]{1,2}[.．、)）](?![0-9０-９])|[(（][0-9０-９]{1,2}[)）]|[一二三四五六七八九十]{1,3}、|[•·‧・･\-－*＊])\s*/;

/** 應備文件：一行一項；去掉頭尾空白與項目符號，空行不算 */
export function splitDocuments(raw: string): string[] {
  const items: string[] = [];
  for (const line of raw.split(LINE_BREAK_RE)) {
    const item = controlsToSpace(line).trim().replace(BULLET_RE, '').trim();
    if (item) items.push(item);
  }
  return items;
}

export type RecruitmentField =
  | 'status'
  | 'applyStart'
  | 'applyEnd'
  | 'deadlineTime'
  | 'resultDate'
  | 'resultTime'
  | 'applyUrl'
  | 'quota'
  | 'goodsRestrictions'
  | 'foodSafetyReq'
  | 'requiredDocuments'
  | 'contactNote'
  | 'method'
  | 'evidenceUrl'
  /** 整筆的問題（例：和現有的一模一樣），顯示在送出按鈕上方 */
  | 'form';

export type RecruitmentErrors = Partial<Record<RecruitmentField, string>>;

/** 送到 admin_add_recruitment／admin_update_recruitment 的招商資料（伺服器格式；整筆取代，每個欄位都送） */
export interface RecruitmentPayload {
  status: RecruitmentStatus;
  /** 'YYYY-MM-DD'（台灣日期） */
  apply_start: string | null;
  /** 'YYYY-MM-DD'（含當天） */
  apply_end: string | null;
  /** 'YYYY-MM-DD HH:MM'（台灣時間） */
  deadline_taipei: string | null;
  result_announce_taipei: string | null;
  apply_method: ApplyMethod | null;
  apply_url: string | null;
  selection: SelectionMethod | null;
  quota: number | null;
  goods_restrictions: string | null;
  food_safety_req: string | null;
  required_documents: string[];
  contact_note: string | null;
}

interface SaveRequestBase {
  venueId: string;
  recruitment: RecruitmentPayload;
  method: ConfirmMethod;
  evidenceUrl: string | null;
}

export type SaveRecruitmentRequest =
  | ({ mode: 'add' } & SaveRequestBase)
  | ({ mode: 'update'; id: string; version: number } & SaveRequestBase);

export type RecruitmentValidation =
  | { ok: true; request: SaveRecruitmentRequest; unchanged: boolean }
  | { ok: false; errors: RecruitmentErrors };

export interface RecruitmentFormOptions {
  /** 判斷「今天」用的時間：畫面傳共用時鐘（useClock），送出時傳 new Date()；不在這裡預設，見 src/lib/clock.ts */
  now: Date;
  /** 更新哪一筆（沒有＝新增） */
  target?: Recruitment | null;
  /** 這個場地現有的招商（重複內容先在手機上擋；更新時自己那筆不算） */
  existing?: readonly Recruitment[];
}

interface ParsedForm {
  start: DateParse;
  end: DateParse;
  deadline: ClockParse;
  resultDate: DateParse;
  resultTime: ClockParse;
  quota: QuotaParse;
  documents: string[];
}

function parseForm(form: RecruitmentForm, today: string): ParsedForm {
  return {
    start: parseDateInput(form.applyStart, today),
    end: parseDateInput(form.applyEnd, today),
    deadline: parseClockInput(form.deadlineTime),
    resultDate: parseDateInput(form.resultDate, today),
    resultTime: parseClockInput(form.resultTime),
    quota: parseQuotaInput(form.quota),
    documents: splitDocuments(form.requiredDocuments),
  };
}

const okDate = (p: DateParse): string | null => (p.ok ? p.value : null);
const okClock = (p: ClockParse): string | null => (p.ok ? p.value : null);

/** 截止、結果公告的 'YYYY-MM-DD HH:MM'（兩格都看得懂才有） */
function deadlineOf(p: ParsedForm): string | null {
  const end = okDate(p.end);
  const time = okClock(p.deadline);
  return end && time ? `${end} ${time}` : null;
}
function resultOf(p: ParsedForm): string | null {
  const date = okDate(p.resultDate);
  const time = okClock(p.resultTime);
  return date && time ? `${date} ${time}` : null;
}

/** 'YYYY-MM-DD HH:MM'（台灣時間）→ 毫秒 */
function taipeiToMs(s: string): number {
  return Date.parse(taipeiDateTimeIso(s.slice(0, 10), s.slice(11)));
}

const trimOrNull = (s: string | null | undefined): string | null => (s ?? '').trim() || null;

/** 兩個時刻是否相同（精確到毫秒，與伺服器比對 timestamptz 相同；舊資料帶秒數就算不同） */
function sameInstant(taipei: string | null, iso: string | null): boolean {
  if (taipei === null || iso === null) return taipei === null && iso === null;
  return taipeiToMs(taipei) === Date.parse(iso);
}

/**
 * 送出的內容和某一筆現有招商是否完全相同（規則同伺服器 private.recruitment_duplicate_exists：
 * 文字欄位去頭尾空白後比、應備文件照順序比）。
 */
export function isSameRecruitmentContent(p: RecruitmentPayload, r: Recruitment): boolean {
  const windowEnd = isDateOnly(r.applyUntil) ? addDays(r.applyUntil, -1) : null;
  return (
    p.status === r.status &&
    p.apply_start === r.applyFrom &&
    p.apply_end === windowEnd &&
    sameInstant(p.deadline_taipei, r.deadlineAt) &&
    sameInstant(p.result_announce_taipei, r.resultAnnounceAt) &&
    p.apply_method === r.applyMethod &&
    p.apply_url === trimOrNull(r.applyUrl) &&
    p.selection === r.selection &&
    p.quota === r.quota &&
    p.goods_restrictions === trimOrNull(r.goodsRestrictions) &&
    p.food_safety_req === trimOrNull(r.foodSafetyReq) &&
    p.contact_note === trimOrNull(r.contactNote) &&
    p.required_documents.length === r.requiredDocuments.length &&
    p.required_documents.every((d, i) => d === (r.requiredDocuments[i] ?? '').trim())
  );
}

/** 標紅色的欄位有幾個（整筆的問題 form 另外顯示，不算在內：畫面上沒有對應的紅色欄位） */
export function countRecruitmentErrors(e: RecruitmentErrors): number {
  return Object.keys(e).filter((k) => k !== 'form').length;
}

const TEXT_FIELDS = [
  ['goodsRestrictions', '品項限制'],
  ['foodSafetyReq', '食安要求'],
  ['contactNote', '聯絡說明'],
] as const;

export function validateRecruitmentForm(
  venueId: string,
  form: RecruitmentForm,
  opts: RecruitmentFormOptions,
): RecruitmentValidation {
  const now = opts.now;
  const p = parseForm(form, taipeiToday(now));
  const errors: RecruitmentErrors = {};

  if (!form.status) errors.status = '請選招商狀態。';

  // 報名期間、截止、結果公告（看不懂的格子各自報錯；比較只在兩邊都看得懂時做）
  if (!p.start.ok) errors.applyStart = p.start.error;
  if (!p.end.ok) errors.applyEnd = p.end.error;
  if (!p.deadline.ok) errors.deadlineTime = p.deadline.error;
  if (!p.resultDate.ok) errors.resultDate = p.resultDate.error;
  if (!p.resultTime.ok) errors.resultTime = p.resultTime.error;
  const start = okDate(p.start);
  const end = okDate(p.end);
  if (start && end && end < start) errors.applyEnd = '結束日不能早於開始日';
  if (p.end.ok && !end && okClock(p.deadline)) errors.deadlineTime = '有截止時間要先填報名結束日（截止那天）';
  if (p.resultDate.ok && p.resultTime.ok) {
    if (p.resultDate.value && !p.resultTime.value) errors.resultTime = '請填幾點（公告沒寫時間就兩格都空白）';
    else if (!p.resultDate.value && p.resultTime.value) errors.resultDate = '請填公告日期';
  }
  const deadline = deadlineOf(p);
  const result = resultOf(p);
  if (result && deadline && taipeiToMs(result) < taipeiToMs(deadline)) {
    errors.resultDate = '結果公告不能早於截止時間';
  } else if (result && start && result.slice(0, 10) < start) {
    errors.resultDate = '結果公告不能早於報名開始日';
  }
  if (form.status === 'always_open' && (end || deadline)) {
    errors.status = '常態招商沒有截止日：有截止日請選「招商中」，或把報名結束日清掉。';
  }

  const applyUrl = form.applyUrl.trim();
  if (applyUrl && !isSafeHttpsUrl(applyUrl)) {
    errors.applyUrl = '網址要以 https:// 開頭、不能有空白或帳號密碼（例：https://www.taichung.gov.tw/…）。';
  }
  if (!p.quota.ok) errors.quota = p.quota.error;

  const texts = {} as Record<(typeof TEXT_FIELDS)[number][0], string>;
  for (const [key, label] of TEXT_FIELDS) {
    texts[key] = form[key].trim();
    if (charCount(texts[key]) > RECRUITMENT_LIMITS.text) {
      errors[key] = `${label}最多 ${RECRUITMENT_LIMITS.text} 個字。`;
    }
  }

  if (p.documents.length > RECRUITMENT_LIMITS.documents) {
    errors.requiredDocuments = `應備文件最多 ${RECRUITMENT_LIMITS.documents} 項（一行一項）。`;
  } else {
    const long = p.documents.findIndex((d) => charCount(d) > RECRUITMENT_LIMITS.document);
    if (long >= 0) {
      errors.requiredDocuments = `第 ${long + 1} 項最多 ${RECRUITMENT_LIMITS.document} 個字（一行一項，說明可寫在品項限制或聯絡說明）。`;
    }
  }

  if (!form.method) errors.method = '請選這筆資料是怎麼確認的。';
  else if (form.method === 'official_notice') {
    const urlError = evidenceUrlError(form.evidenceUrl);
    if (urlError) errors.evidenceUrl = urlError;
  }

  if (Object.keys(errors).length > 0 || !form.status || !form.method || !p.quota.ok) {
    return { ok: false, errors };
  }

  const recruitment: RecruitmentPayload = {
    status: form.status,
    apply_start: start,
    apply_end: end,
    deadline_taipei: deadline,
    result_announce_taipei: result,
    apply_method: form.applyMethod,
    apply_url: applyUrl || null,
    selection: form.selection,
    quota: p.quota.value,
    goods_restrictions: texts.goodsRestrictions || null,
    food_safety_req: texts.foodSafetyReq || null,
    required_documents: p.documents,
    contact_note: texts.contactNote || null,
  };

  const target = opts.target ?? null;
  const dup = (opts.existing ?? []).some((r) => r.id !== target?.id && isSameRecruitmentContent(recruitment, r));
  if (dup) {
    return {
      ok: false,
      errors: {
        form: target
          ? '這個場地已經有另一筆內容完全一樣的招商資訊，不用改成一樣的。'
          : '這個場地已經有一筆內容完全一樣的招商資訊，不用重複新增（要重新確認那一筆，請按它的「更新這筆」）。',
      },
    };
  }

  const base: SaveRequestBase = {
    venueId,
    recruitment,
    method: form.method,
    // 只有官方公告送網址：切換確認方式後藏起來的欄位不會被偷偷送出
    evidenceUrl: form.method === 'official_notice' ? form.evidenceUrl.trim() : null,
  };
  return target
    ? {
        ok: true,
        request: { mode: 'update', id: target.id, version: target.version, ...base },
        unchanged: isSameRecruitmentContent(recruitment, target),
      }
    : { ok: true, request: { mode: 'add', ...base }, unchanged: false };
}

/** 日期格底下的說明：「＝ 2027/1/10（日）」，沒寫年份時加「（沒寫年份，當成 2027 年）」；看不懂或空白回傳 null */
export function dateInputHint(raw: string, now: Date): string | null {
  return dateParseHint(parseDateInput(raw, taipeiToday(now)));
}

const MOBILE_RE = /09\d{2}[-\s]?\d{3}[-\s]?\d{3}/;

/** 文字裡有沒有手機號碼（全形數字也算）：公開的說明只寫管理或主辦單位的電話，不放個人攤商的手機（CLAUDE.md §8） */
export function hasMobileNumber(text: string): boolean {
  return MOBILE_RE.test(toHalfWidth(text));
}

/**
 * 送出前的提醒（不擋送出）：期限已過卻選「招商中」、招商中卻沒有結束日、日期在一年以後（年份打錯）、
 * 線上表單沒附網址、聯絡說明有手機號碼。只看得懂的欄位才判斷。
 */
export function recruitmentWarnings(form: RecruitmentForm, now: Date): string[] {
  const today = taipeiToday(now);
  const p = parseForm(form, today);
  const warnings: string[] = [];
  const end = okDate(p.end);
  const deadline = deadlineOf(p);

  if (form.status === 'open') {
    const preview = {
      status: 'open' as const,
      applyUntil: end ? addDays(end, 1) : null,
      deadlineAt: deadline ? taipeiDateTimeIso(deadline.slice(0, 10), deadline.slice(11)) : null,
    };
    if (effectiveRecruitmentStatus(preview, now) === 'closed') {
      warnings.push('報名期限已經過了：存了公開頁會顯示「已截止」。確定還在招商的話，請檢查日期（年份）。');
    } else if (p.end.ok && !end) {
      warnings.push('「招商中」但沒有報名結束日：公開頁會一直顯示「招商中」，招商結束時要記得回來改狀態。');
    }
  }
  const far = [okDate(p.start), end, okDate(p.resultDate)].find((d) => d !== null && diffDays(today, d) > 365);
  if (far) warnings.push(`有日期在一年以後（${toFormDate(far)}），請確認年份。`);
  if (form.applyMethod === 'online_form' && !form.applyUrl.trim()) {
    warnings.push('報名方式是線上表單，但沒有報名網址：有網址的話貼上，攤販才找得到表單。');
  }
  if (hasMobileNumber(form.contactNote)) {
    warnings.push('聯絡說明裡有手機號碼：請確認是主辦或管理單位公開的聯絡電話（不能放個人攤商的電話）。');
  }
  return warnings;
}

/** 確認方式決定的可信度（與伺服器 private.create_staff_source 相同） */
export function levelOfMethod(method: ConfirmMethod | null): VerificationLevel {
  return method === 'official_notice' ? 'official_confirmed' : 'staff_verified';
}

/**
 * 表單目前內容的預覽（和公開場地頁同一個元件顯示）：看得懂的欄位照實際會存的樣子呈現，
 * 看不懂的欄位先不顯示（錯誤訊息在該格底下）。還沒選狀態回傳 null。
 */
export function recruitmentPreview(
  venueId: string,
  form: RecruitmentForm,
  now: Date,
): Recruitment | null {
  if (!form.status) return null;
  const p = parseForm(form, taipeiToday(now));
  const end = okDate(p.end);
  const deadline = deadlineOf(p);
  const result = resultOf(p);
  const url = form.applyUrl.trim();
  const text = (s: string) => s.trim() || null;
  return {
    id: 'preview',
    venueId,
    status: form.status,
    applyFrom: okDate(p.start),
    applyUntil: end ? addDays(end, 1) : null,
    deadlineAt: deadline ? taipeiDateTimeIso(deadline.slice(0, 10), deadline.slice(11)) : null,
    resultAnnounceAt: result ? taipeiDateTimeIso(result.slice(0, 10), result.slice(11)) : null,
    applyMethod: form.applyMethod,
    // 預覽也只放安全的網址（不安全的網址按鈕不會出現，錯誤在該格底下）
    applyUrl: url && isSafeHttpsUrl(url) ? url : null,
    selection: form.selection,
    quota: p.quota.ok ? p.quota.value : null,
    goodsRestrictions: text(form.goodsRestrictions),
    foodSafetyReq: text(form.foodSafetyReq),
    requiredDocuments: p.documents,
    contactNote: text(form.contactNote),
    verificationLevel: levelOfMethod(form.method),
    verifiedAt: now.toISOString(),
    version: 1,
  };
}

export class SavedRecruitmentFormatError extends Error {
  constructor() {
    super('招商資訊的回傳格式不對');
    this.name = 'SavedRecruitmentFormatError';
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** daterange 的文字（資料庫一律正規化成 [含,不含)；沒有下界是 "(,"） */
const RANGE_RE = /^[[(](\d{4}-\d{2}-\d{2})?,(\d{4}-\d{2}-\d{2})?[)\]]$/;
// Record 而不是陣列：資料庫新增種類時，TypeScript 會要求這裡一起補上
const STATUS_SET: Readonly<Record<RecruitmentStatus, true>> = {
  not_announced: true,
  open: true,
  closed: true,
  full: true,
  always_open: true,
};
const APPLY_METHOD_SET: Readonly<Record<ApplyMethod, true>> = {
  online_form: true,
  phone: true,
  onsite: true,
  email: true,
  line: true,
  other: true,
};
const SELECTION_SET: Readonly<Record<SelectionMethod, true>> = {
  first_come: true,
  lottery: true,
  tender: true,
  invitation: true,
  review: true,
};
const LEVEL_SET: Readonly<Record<VerificationLevel, true>> = {
  official_confirmed: true,
  staff_verified: true,
  community_reported: true,
  unverified: true,
};
const isKey = <T extends string>(set: Readonly<Record<T, true>>, v: unknown): v is T =>
  typeof v === 'string' && Object.prototype.hasOwnProperty.call(set, v);
const optStr = (v: unknown): string | null | undefined => (v === null ? null : typeof v === 'string' ? v : undefined);
const optKey = <T extends string>(set: Readonly<Record<T, true>>, v: unknown): T | null | undefined =>
  v === null ? null : isKey(set, v) ? v : undefined;
/** timestamptz 文字：null 或 Date 讀得懂的字串 */
const optInstant = (v: unknown): string | null | undefined =>
  v === null ? null : typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : undefined;

/** admin_add_recruitment／admin_update_recruitment 的回傳（伺服器實際存的值）→ App 的 Recruitment */
export function parseSavedRecruitment(raw: unknown): Recruitment {
  if (!raw || typeof raw !== 'object') throw new SavedRecruitmentFormatError();
  const r = raw as Record<string, unknown>;
  // 看不懂的期間文字（含 'empty'：資料表不允許空區間）是格式錯誤，不能當成「沒有報名期間」
  const range =
    r.apply_window === null
      ? null
      : typeof r.apply_window === 'string'
        ? (RANGE_RE.exec(r.apply_window) ?? undefined)
        : undefined;
  const deadlineAt = optInstant(r.deadline_at);
  const resultAnnounceAt = optInstant(r.result_announce_at);
  const applyMethod = optKey(APPLY_METHOD_SET, r.apply_method);
  const selection = optKey(SELECTION_SET, r.selection);
  const applyUrl = optStr(r.apply_url);
  const goodsRestrictions = optStr(r.goods_restrictions);
  const foodSafetyReq = optStr(r.food_safety_req);
  const contactNote = optStr(r.contact_note);
  const quota = r.quota === null ? null : Number.isInteger(r.quota) ? (r.quota as number) : undefined;
  if (
    typeof r.id !== 'string' ||
    !UUID_RE.test(r.id) ||
    typeof r.venue_id !== 'string' ||
    !UUID_RE.test(r.venue_id) ||
    !Number.isInteger(r.version) ||
    (r.version as number) < 1 ||
    !isKey(STATUS_SET, r.status) ||
    range === undefined ||
    deadlineAt === undefined ||
    resultAnnounceAt === undefined ||
    applyMethod === undefined ||
    selection === undefined ||
    applyUrl === undefined ||
    quota === undefined ||
    goodsRestrictions === undefined ||
    foodSafetyReq === undefined ||
    contactNote === undefined ||
    !Array.isArray(r.required_documents) ||
    !r.required_documents.every((d) => typeof d === 'string') ||
    !isKey(LEVEL_SET, r.verification_level) ||
    typeof r.verified_at !== 'string' ||
    Number.isNaN(Date.parse(r.verified_at))
  ) {
    throw new SavedRecruitmentFormatError();
  }
  return {
    id: r.id,
    venueId: r.venue_id,
    status: r.status,
    applyFrom: range?.[1] ?? null,
    applyUntil: range?.[2] ?? null,
    applyMethod,
    applyUrl,
    selection,
    quota,
    goodsRestrictions,
    foodSafetyReq,
    requiredDocuments: r.required_documents as string[],
    contactNote,
    deadlineAt,
    resultAnnounceAt,
    verificationLevel: r.verification_level,
    verifiedAt: r.verified_at,
    version: r.version as number,
  };
}
