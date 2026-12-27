/**
 * 營業時段工具：星期遮罩/週期格式化、跨午夜時段、目前是否營業。
 *
 * 時區：台灣（Asia/Taipei）自 1979 年起無日光節約時間，固定 UTC+8。
 * 這裡直接以 UTC+8 換算，不依賴執行環境的 Intl 時區資料（Hermes/Jest 結果一致）。
 */
import { addDays, formatDate, isDateInPeriods, type Period } from '@/lib/datetime';
import { sharedNote } from '@/lib/sharedNote';
import type { IsoWeekday, Recurrence, VenueSession } from '@/types/domain';

export const TAIPEI_OFFSET_MINUTES = 8 * 60;

export const WEEKDAY_ZH: Readonly<Record<IsoWeekday, string>> = {
  1: '一',
  2: '二',
  3: '三',
  4: '四',
  5: '五',
  6: '六',
  7: '日',
};

const ALL_DAYS: IsoWeekday[] = [1, 2, 3, 4, 5, 6, 7];
/** 農曆日的中文（索引＝日；0 不用） */
export const LUNAR_DAY_ZH: readonly string[] = [
  '',
  '初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十',
  '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十',
  '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十',
];

/** 台灣當地時間的日期與分鐘 */
export interface TaipeiClock {
  /** ISO 星期 1–7 */
  weekday: IsoWeekday;
  /** 0–1439 */
  minutes: number;
  /** 'YYYY-MM-DD' */
  date: string;
}

export function toTaipeiClock(now: Date): TaipeiClock {
  const local = new Date(now.getTime() + TAIPEI_OFFSET_MINUTES * 60 * 1000);
  const jsDay = local.getUTCDay(); // 0 = 週日
  const weekday = (jsDay === 0 ? 7 : jsDay) as IsoWeekday;
  const minutes = local.getUTCHours() * 60 + local.getUTCMinutes();
  const date = `${local.getUTCFullYear()}-${String(local.getUTCMonth() + 1).padStart(2, '0')}-${String(local.getUTCDate()).padStart(2, '0')}`;
  return { weekday, minutes, date };
}

/** 'HH:MM' 或 'HH:MM:SS' → 分鐘；格式錯誤回傳 null */
export function parseTimeToMinutes(t: string | null | undefined): number | null {
  if (!t) return null;
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(t.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 24 || min > 59) return null;
  return h * 60 + min;
}

/** 'HH:MM:SS' → 'HH:MM' */
export function normalizeTime(t: string | null | undefined): string | null {
  const minutes = parseTimeToMinutes(t);
  if (minutes == null) return null;
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/** 營業時間文字：「06:00–12:00」，跨午夜為「17:00–翌日01:00」 */
export function formatTimeRange(
  opensAt: string | null,
  closesAt: string | null,
  closesNextDay = false,
): string {
  const o = normalizeTime(opensAt);
  const c = normalizeTime(closesAt);
  if (!o && !c) return '時間未提供';
  if (o && !c) return `${o} 起`;
  if (!o && c) return `至${closesNextDay ? '翌日' : ''}${c}`;
  return `${o}–${closesNextDay ? '翌日' : ''}${c}`;
}

/** 依星期排序並去重 */
function sortDays(days: readonly number[]): IsoWeekday[] {
  return Array.from(new Set(days))
    .filter((d): d is IsoWeekday => d >= 1 && d <= 7)
    .sort((a, b) => a - b);
}

/**
 * 星期清單文字：連續 3 天以上用「至」。
 * 例：[1,2,3,4,5] → 週一至週五；[6,7] → 每週六、日；[1,2,3,5,6,7] → 週一至週三、週五至週日
 */
export function formatWeekdays(days: readonly number[]): string {
  const sorted = sortDays(days);
  if (sorted.length === 0) return '';
  if (sorted.length === 7) return '每天';
  const groups: IsoWeekday[][] = [];
  for (const d of sorted) {
    const last = groups[groups.length - 1];
    if (last && last[last.length - 1] === d - 1) last.push(d);
    else groups.push([d]);
  }
  if (groups.every((g) => g.length < 3)) {
    return `每週${sorted.map((d) => WEEKDAY_ZH[d]).join('、')}`;
  }
  return groups
    .map((g) =>
      g.length >= 3
        ? `週${WEEKDAY_ZH[g[0]]}至週${WEEKDAY_ZH[g[g.length - 1]]}`
        : g.map((d) => `週${WEEKDAY_ZH[d]}`).join('、'),
    )
    .join('、');
}

/** 週期文字：「每週六、日」「每天（週一公休）」「農曆每月初一、十五」「不定期」「營業日未提供」 */
export function formatRecurrence(r: Recurrence): string {
  switch (r.kind) {
    case 'weekly':
      return formatWeekdays(r.byday) || '每週（日期未提供）';
    case 'daily': {
      const except = sortDays(r.exceptByday ?? []);
      if (except.length === 0) return '每天';
      return `每天（週${except.map((d) => WEEKDAY_ZH[d]).join('、')}公休）`;
    }
    case 'lunar_monthly': {
      const days = Array.from(new Set(r.days))
        .filter((d) => d >= 1 && d <= 30)
        .sort((a, b) => a - b);
      if (days.length === 0) return '農曆每月（日期未提供）';
      return `農曆每月${days.map((d) => LUNAR_DAY_ZH[d]).join('、')}`;
    }
    case 'irregular':
      return r.note ? `不定期（${r.note}）` : '不定期';
    case 'unknown':
      return '營業日未提供';
  }
}

/** 只知道是哪一種市場：營業日、開始和收攤時間都還沒有資料（ADR-0017 補充三十八） */
export function isTypeOnlySession(s: Pick<VenueSession, 'recurrence' | 'opensAt' | 'closesAt'>): boolean {
  return s.recurrence.kind === 'unknown' && s.opensAt === null && s.closesAt === null;
}

/**
 * 一個時段的「哪幾天・幾點」：「每週六、日・06:00–12:00」。
 * 兩樣都沒有時併成一句：「營業日未提供・時間未提供」像是壞掉的畫面。
 */
export function formatSessionWhen(
  s: Pick<VenueSession, 'recurrence' | 'opensAt' | 'closesAt' | 'closesNextDay'>,
  separator = '・',
): string {
  if (isTypeOnlySession(s)) return '營業日、營業時間還沒有資料';
  return `${formatRecurrence(s.recurrence)}${separator}${formatTimeRange(s.opensAt, s.closesAt, s.closesNextDay)}`;
}

/** 該週期在某個 ISO 星期是否營業；農曆、不定期、未提供沒辦法用星期判斷，回傳 null */
export function operatesOnWeekday(r: Recurrence, weekday: IsoWeekday): boolean | null {
  switch (r.kind) {
    case 'weekly':
      return r.byday.includes(weekday);
    case 'daily':
      return !(r.exceptByday ?? []).includes(weekday);
    case 'lunar_monthly':
    case 'irregular':
    case 'unknown':
      return null;
  }
}

/** 週期中的營業星期（農曆、不定期、未提供回傳 null） */
export function weekdaysOf(r: Recurrence): IsoWeekday[] | null {
  switch (r.kind) {
    case 'weekly':
      return sortDays(r.byday);
    case 'daily':
      return ALL_DAYS.filter((d) => !(r.exceptByday ?? []).includes(d));
    default:
      return null;
  }
}

/** 時段還沒結束（上界不含；還沒開始的也算；null＝不限）——與 v_venue_cards 的 session_types、weekdays 相同 */
export function sessionNotEnded(s: Pick<VenueSession, 'validUntil'>, today: string): boolean {
  return !s.validUntil || s.validUntil > today;
}

/** 還沒結束的時段合起來，每週哪幾天營業（由小到大）；農曆、不定期、未提供的不算，可能是空的 */
export function openWeekdays(sessions: readonly Pick<VenueSession, 'recurrence' | 'validUntil'>[], today: string): IsoWeekday[] {
  return sortDays(sessions.flatMap((s) => (sessionNotEnded(s, today) ? (weekdaysOf(s.recurrence) ?? []) : [])));
}

/** 每月平均週數（與 DB venue_operating_days_per_month 相同：365.25 ÷ 7 ÷ 12 ≈ 4.348） */
export const WEEKS_PER_MONTH = 365.25 / 7 / 12;
/** 每月平均日數（365.25 ÷ 12 ≈ 30.44） */
export const DAYS_PER_MONTH = 365.25 / 12;

/**
 * 每月營業日數估算（供攤位費換算每營業日；規則與 DB public.venue_operating_days_per_month 一致）：
 * - weekly / daily：營業星期的聯集 × 365.25 ÷ 7 ÷ 12（同一天多時段只算一次，
 *   例：同一公有市場的早市與黃昏市場）
 * - lunar_monthly：農曆固定日數直接加總
 * - irregular、unknown：無法推算，略過
 * 完全無法推算 → null。回傳值取到小數 4 位（顯示時再四捨五入）。
 * 呼叫端應只傳入「目前有效」的時段（見 isSessionValidOn）。
 */
export function operatingDaysPerMonth(recurrences: readonly Recurrence[]): number | null {
  const weekdays = new Set<IsoWeekday>();
  const lunarDays = new Set<number>();
  for (const r of recurrences) {
    if (r.kind === 'lunar_monthly') {
      r.days.forEach((d) => lunarDays.add(d));
      continue;
    }
    weekdaysOf(r)?.forEach((d) => weekdays.add(d));
  }
  if (weekdays.size === 0 && lunarDays.size === 0) return null;
  return Math.round((weekdays.size * WEEKS_PER_MONTH + lunarDays.size) * 1e4) / 1e4;
}

/** 時段在某個台灣日期（'YYYY-MM-DD'）是否有效（validFrom 含、validUntil 不含） */
export function isSessionValidOn(
  session: Pick<VenueSession, 'validFrom' | 'validUntil'>,
  date: string,
): boolean {
  return isWithinValidity(session, date);
}

function isWithinValidity(session: Pick<VenueSession, 'validFrom' | 'validUntil'>, date: string): boolean {
  if (session.validFrom && date < session.validFrom) return false;
  if (session.validUntil && date >= session.validUntil) return false;
  return true;
}

function previousDate(date: string): string {
  const t = Date.parse(`${date}T00:00:00Z`) - 24 * 60 * 60 * 1000;
  return new Date(t).toISOString().slice(0, 10);
}

/** 判斷公開頁面要不要列一個時段，需要的欄位 */
export type PublicSessionFields = Pick<
  VenueSession,
  'sessionType' | 'recurrence' | 'opensAt' | 'closesAt' | 'validFrom' | 'validUntil'
>;

/** 公開頁面的一個營業時段＋它的期間說明 */
export interface PublicSession<T> {
  session: T;
  /** 還沒開始（「從某天起改」的新時段）：不判斷營業中／休息中，標「自 2027/01/01 起」 */
  upcoming: boolean;
  /** 「自 2027/01/01 起」「到 2026/12/31 為止」；目前有效、又沒有結束日是 null */
  periodText: string | null;
}

/**
 * 公開頁面（場地頁、地圖摘要卡）要列的營業時段：只列目前有效與未來才開始的，與伺服器地圖、搜尋的時段分類同一條線
 * （結束日在今天之後；結束日不含）。已結束的時段（改時間後留下的舊時段、不開了的時段）留在資料庫當紀錄、不列出：
 * 攤販同時看到新舊兩種時間，會以為兩種都有。
 * - 順序：目前有效的在前（照原本的順序：repository 依開始時間；同一種市場分平日、假日的照星期排，weekdaysFirst），
 *   未來才開始的在後、依開始日由近到遠。
 * - 期間：未來才開始「自 2027/01/01 起」；目前有效、有結束日「到 2026/12/31 為止」（結束日不含，寫前一天）；
 *   目前有效、沒有結束日不寫（開始日已經過了，寫出來沒有幫助）。
 * - 「今天」用台灣日期（呼叫端傳入，toTaipeiClock）。最後一晚跨過半夜的時段，過了 0 點就不列（與伺服器同一條線）。
 * - 只知道類型的時段（isTypeOnlySession），同一種市場已經有寫了哪幾天或幾點的現行時段就不列：查到時間之後新增一筆、
 *   沒有把原本那筆換掉，畫面會同時寫「早市 每天 06:00–12:00」和「早市 還沒有資料」。
 */
export function publicSessions<T extends PublicSessionFields>(
  sessions: readonly T[],
  today: string,
): PublicSession<T>[] {
  const current: PublicSession<T>[] = [];
  const upcoming: { from: string; item: PublicSession<T> }[] = [];
  for (const s of sessions) {
    if (s.validUntil !== null && s.validUntil <= today) continue;
    if (s.validFrom !== null && s.validFrom > today) {
      upcoming.push({ from: s.validFrom, item: { session: s, upcoming: true, periodText: `自 ${formatDate(s.validFrom)} 起` } });
    } else {
      const periodText = s.validUntil !== null ? `到 ${formatDate(addDays(s.validUntil, -1))} 為止` : null;
      current.push({ session: s, upcoming: false, periodText });
    }
  }
  // sort 是穩定排序：同一天開始的保持原本順序
  upcoming.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
  const detailed = new Set(current.filter(({ session: s }) => !isTypeOnlySession(s)).map(({ session: s }) => s.sessionType));
  const shown = current.filter(({ session: s }) => !isTypeOnlySession(s) || !detailed.has(s.sessionType));
  return [...weekdaysFirst(shown), ...upcoming.map((u) => u.item)];
}

/**
 * 同一種市場照星期分成好幾個時段時（平日 10:00–19:00、假日 09:00–20:00），照星期排、平日在前。照開始時間排的話，假日通常
 * 比較早開，「每週六、日」會跑到「週一至週五」上面，讀起來是反的。
 * 只有這種市場的每個時段都是「每週固定幾天」而且日子不重疊才重排：同一天有好幾個時段的（一樓與二樓、批發與零售）照開始時間
 * 比較好懂。別種市場的位置不動。
 */
function weekdaysFirst<T extends PublicSessionFields>(items: readonly PublicSession<T>[]): PublicSession<T>[] {
  const result = [...items];
  for (const type of new Set(items.map(({ session }) => session.sessionType))) {
    const slots = items.flatMap(({ session: s }, slot) =>
      s.sessionType === type ? [{ slot, days: s.recurrence.kind === 'weekly' ? sortDays(s.recurrence.byday) : [] }] : [],
    );
    const days = slots.flatMap((s) => s.days);
    if (slots.some((s) => s.days.length === 0) || new Set(days).size !== days.length) continue;
    const ordered = [...slots].sort((a, b) => a.days[0] - b.days[0]);
    slots.forEach(({ slot }, i) => {
      result[slot] = items[ordered[i].slot];
    });
  }
  return result;
}

/**
 * 場地頁列出的每個時段備註都一字不差時，回傳那句備註（畫面只在最後寫一次），否則 null（各寫各的）。
 * 例：平日、假日分成兩個時段，出處和提醒是同一句。規則見 sharedNote。
 */
export function sharedSessionNote(sessions: readonly Pick<VenueSession, 'note'>[]): string | null {
  return sharedNote(sessions.map((s) => s.note?.trim() || null));
}

/** 「說明（以上 2 個時段都適用）：…」：緊接在時段後面，不寫會看成只有最後一個時段是這樣 */
export function sharedSessionNoteText(note: string, count: number): string {
  return `說明（以上 ${count} 個時段都適用）：${note}`;
}

/**
 * 某時段在指定時間（以台灣時間判斷）是否營業中。
 * - 跨午夜（closesNextDay）：前一天開市的場次在今天凌晨 closesAt 之前仍算營業
 * - 農曆、不定期、未提供的營業日，或缺少時間 → null（不確定，UI 不顯示「營業中」）
 * - closures：例外休市（venue_closures）。看的是「那一場開市的日子」：夜市 2/4 晚上開到 2/5 凌晨 1 點，
 *   2/5 開始休市的話，2/5 凌晨那一場（2/4 開市）照常營業；休市最後一天晚上開市、隔天凌晨收的那一場不算營業。
 */
export function isSessionOpenAt(
  session: Pick<
    VenueSession,
    'recurrence' | 'opensAt' | 'closesAt' | 'closesNextDay' | 'validFrom' | 'validUntil'
  >,
  now: Date,
  closures: readonly Period[] = [],
): boolean | null {
  const open = parseTimeToMinutes(session.opensAt);
  const close = parseTimeToMinutes(session.closesAt);
  if (open == null || close == null) return null;
  const clock = toTaipeiClock(now);
  const today = operatesOnWeekday(session.recurrence, clock.weekday);
  if (today == null) return null;
  /** 這個日子開市的那一場有沒有開：時段在有效期間內、那天不休市 */
  const runsOn = (date: string) => isWithinValidity(session, date) && !isDateInPeriods(closures, date);

  if (!session.closesNextDay) {
    return today && runsOn(clock.date) && clock.minutes >= open && clock.minutes < close;
  }
  // 跨午夜：今天 open 之後，或昨天開市、今天 close 之前
  if (today && runsOn(clock.date) && clock.minutes >= open) return true;
  const yesterdayWeekday = (clock.weekday === 1 ? 7 : clock.weekday - 1) as IsoWeekday;
  const yesterday = operatesOnWeekday(session.recurrence, yesterdayWeekday);
  return Boolean(yesterday) && runsOn(previousDate(clock.date)) && clock.minutes < close;
}

/**
 * 場地目前是否營業：
 * - 任一時段正在營業 → true
 * - 沒有時段正在營業，但**任一**時段無法判斷（例如農曆、不定期、營業日未提供）→ null（不能說「今天休息」）
 * - 沒有任何時段 → null
 * - 其餘（每個時段都能判斷且都不在營業）→ false
 */
export function isOpenNow(
  sessions: readonly Pick<
    VenueSession,
    'recurrence' | 'opensAt' | 'closesAt' | 'closesNextDay' | 'validFrom' | 'validUntil'
  >[],
  now: Date,
  closures: readonly Period[] = [],
): boolean | null {
  let unknown = false;
  for (const s of sessions) {
    const r = isSessionOpenAt(s, now, closures);
    if (r === true) return true;
    if (r == null) unknown = true;
  }
  if (sessions.length === 0) return null;
  return unknown ? null : false;
}

/** 營業時段列的狀態徽章（OPEN_STATUS 的 key）：營業中／非營業時間／今天休市／春節請先確認 */
export type OpenStatus = 'open' | 'closed' | 'holiday' | 'newyear';

/**
 * 營業時段列要標什麼：正在營業 →「營業中」；今天在休市期間 →「今天休市」（不寫「非營業時間」：那會讓人以為晚一點就開）；
 * 其他照時段算；農曆、不定期、營業日未提供、沒有時間的不標（null），但今天休市一樣標（整個場地今天不開，與時段的寫法無關）。
 *
 * newYear：這個場地要先確認的春節期間（src/lib/newYear.ts newYearToConfirm；不用提醒時傳 null）。那幾天照平常時段算
 * 不準，「營業中」「非營業時間」都改標「春節請先確認」。和休市一樣看「那一場開市的日子」：除夕前一晚開到凌晨的
 * 那一場照常營業；初五晚上開市、初六凌晨才收的那一場要先確認。
 */
export function sessionOpenStatus(
  session: Pick<VenueSession, 'recurrence' | 'opensAt' | 'closesAt' | 'closesNextDay' | 'validFrom' | 'validUntil'>,
  now: Date,
  closures: readonly Period[],
  newYear: Period | null,
): OpenStatus | null {
  // 春節那幾天先當成不開來算：這樣還算「正在營業」的，才是真的照平常時段開的那一場
  if (isSessionOpenAt(session, now, withNewYear(closures, newYear)) === true) return 'open';
  const { date } = toTaipeiClock(now);
  if (isDateInPeriods(closures, date)) return 'holiday';
  const usual = isSessionOpenAt(session, now, closures);
  // 只剩一種「平常算營業中」：那一場是春節期間開市的
  if (usual === true) return 'newyear';
  if (usual === null) return null;
  return newYear !== null && isDateInPeriods([newYear], date) && isWithinValidity(session, date) ? 'newyear' : 'closed';
}

function withNewYear(closures: readonly Period[], newYear: Period | null): readonly Period[] {
  return newYear === null ? closures : [...closures, newYear];
}

/**
 * 場地頁標題列：有時段正在營業 →「營業中」；今天在休市期間 →「今天休市」；有時段要標「春節請先確認」就跟著標；
 * 其他不標（標題列不寫「非營業時間」）
 */
export function venueOpenStatus(
  sessions: readonly Pick<
    VenueSession,
    'recurrence' | 'opensAt' | 'closesAt' | 'closesNextDay' | 'validFrom' | 'validUntil'
  >[],
  now: Date,
  closures: readonly Period[],
  newYear: Period | null,
): Exclude<OpenStatus, 'closed'> | null {
  if (isOpenNow(sessions, now, withNewYear(closures, newYear)) === true) return 'open';
  if (isDateInPeriods(closures, toTaipeiClock(now).date)) return 'holiday';
  return sessions.some((s) => sessionOpenStatus(s, now, closures, newYear) === 'newyear') ? 'newyear' : null;
}
