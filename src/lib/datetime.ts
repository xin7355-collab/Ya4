/**
 * 日期與時刻（台灣時間，UTC+8，無日光節約；CLAUDE.md §5.1）。
 *
 * - 全天性日期（'YYYY-MM-DD'）一律當字串處理，**禁止 `new Date('YYYY-MM-DD')`**
 *   （會被當成 UTC 午夜，在海外時區差一天）。需要運算時用 Date.UTC 拆欄位計算。
 * - 有明確時刻的欄位（timestamptz，例：報名截止 17:00）以台灣時間顯示到分鐘。
 * - 不依賴 Intl 時區資料（Hermes／Jest／瀏覽器結果一致）。
 */
import type { IsoWeekday } from '@/types/domain';

const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const WEEKDAY_SHORT: Readonly<Record<IsoWeekday, string>> = {
  1: '一',
  2: '二',
  3: '三',
  4: '四',
  5: '五',
  6: '六',
  7: '日',
};

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isDateOnly(s: string | null | undefined): s is string {
  return typeof s === 'string' && DATE_ONLY_RE.test(s);
}

function parseDateOnly(date: string): { y: number; m: number; d: number } {
  const m = DATE_ONLY_RE.exec(date);
  if (!m) throw new Error(`不是 YYYY-MM-DD：${date}`);
  return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
}

/** 'YYYY-MM-DD' 加減天數（字串進、字串出） */
export function addDays(date: string, days: number): string {
  const { y, m, d } = parseDateOnly(date);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
}

/** 'YYYY-MM-DD' 的下個月 1 日（12 月跨年） */
export function firstOfNextMonth(date: string): string {
  const { y, m } = parseDateOnly(date);
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
}

/** 'YYYY-MM-DD' 那個月的最後一天（大小月、閏年 2 月由下個月 1 日減一天算出） */
export function lastOfMonth(date: string): string {
  return addDays(firstOfNextMonth(date), -1);
}

/** 'YYYY-MM-DD' 的 ISO 星期（1＝週一…7＝週日） */
export function weekdayOfDate(date: string): IsoWeekday {
  const { y, m, d } = parseDateOnly(date);
  const js = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return (js === 0 ? 7 : js) as IsoWeekday;
}

/** 兩個 'YYYY-MM-DD' 相差的天數（b − a） */
export function diffDays(a: string, b: string): number {
  const pa = parseDateOnly(a);
  const pb = parseDateOnly(b);
  return Math.round((Date.UTC(pb.y, pb.m - 1, pb.d) - Date.UTC(pa.y, pa.m - 1, pa.d)) / DAY_MS);
}

/** 'YYYY-MM-DD' → '2026/12/10'（DESIGN §1 日期格式）；不是日期字串就原樣回傳 */
export function formatDate(date: string | null | undefined): string {
  if (!date) return '—';
  if (!isDateOnly(date)) return date;
  return date.replace(/-/g, '/');
}

/**
 * 'YYYY-MM-DD' → 「2026 年 11 月 2 日」：給 VoiceOver 念的日期（APP_SPEC §5.4）。
 * 畫面上的「2026/11/02」「11/02」念出來是一串數字與斜線，聽不出是日期；月、日不補零（念「11 月 2 日」，不念「02 日」）。
 */
export function formatSpokenDate(date: string): string {
  const { y, m, d } = parseDateOnly(date);
  return `${y} 年 ${m} 月 ${d} 日`;
}

/** 'YYYY-MM-DD' → '12/10'（按鈕這種放不下星期的地方；沒有年份，只用在一兩個月內的日期） */
export function formatMonthDay(date: string): string {
  const { m, d } = parseDateOnly(date);
  return `${m}/${d}`;
}

/** 'YYYY-MM-DD' → '12/10（四）' */
export function formatShortDate(date: string): string {
  return `${formatMonthDay(date)}（${WEEKDAY_SHORT[weekdayOfDate(date)]}）`;
}

/**
 * 近期的日期（休市日期等）：和今天（台灣日期）同一年寫「2/5（五）」，不是同一年寫「2027/02/05（五）」——
 * 與報名截止（formatDeadline）同一種寫法。只寫月日的話，12 月看到「1/20」要自己想是哪一年。
 */
export function formatNearDate(date: string, today: string): string {
  if (date.slice(0, 4) === today.slice(0, 4)) return formatShortDate(date);
  return `${formatDate(date)}（${WEEKDAY_SHORT[weekdayOfDate(date)]}）`;
}

/**
 * 近期的一段日子（last 是最後一天，含）：「2/5（五）–2/9（二）」；不是今年的「2027/02/05（五）–02/09（二）」——
 * 同一年的年份只寫一次，手機上一行放得下。只有一天就寫一個日期。
 */
export function formatNearRange(from: string, last: string, today: string): string {
  if (from === last) return formatNearDate(from, today);
  const year = from.slice(0, 4);
  const lastDay = formatNearDate(last, today);
  return `${formatNearDate(from, today)}–${last.startsWith(year) ? lastDay.replace(`${year}/`, '') : lastDay}`;
}

/**
 * 日期區間（daterange 上界不含）→ 「2026/11/15 至 2026/12/30」。
 * until 為不含的上界，顯示時減一天成為最後一天。
 */
export function formatDateRange(from: string | null, untilExclusive: string | null): string | null {
  const last = isDateOnly(untilExclusive) ? addDays(untilExclusive, -1) : null;
  if (from && last) return `${formatDate(from)} 至 ${formatDate(last)}`;
  if (from) return `${formatDate(from)} 起`;
  if (last) return `至 ${formatDate(last)}`;
  return null;
}

/** 日期區間 [from, until)（與 SQL daterange 相同：until 不含）；null＝沒有開始日／沒有結束日 */
export interface Period {
  from: string | null;
  until: string | null;
}

/** 兩段期間是否重疊（與 SQL 的 daterange && 相同：結束日不含，所以「接著」不算重疊） */
export function periodsOverlap(a: Period, b: Period): boolean {
  const aBeforeBEnds = a.from === null || b.until === null || a.from < b.until;
  const bBeforeAEnds = b.from === null || a.until === null || b.from < a.until;
  return aBeforeBEnds && bBeforeAEnds;
}

/** 某一天（'YYYY-MM-DD'）在不在任何一段期間裡（與 SQL 的 daterange @> date 相同：開始日含、結束日不含） */
export function isDateInPeriods(periods: readonly Period[], date: string): boolean {
  return periods.some((p) => (p.from === null || p.from <= date) && (p.until === null || date < p.until));
}

export interface TaipeiDateTime {
  /** 'YYYY-MM-DD'（台灣日期） */
  date: string;
  /** 'HH:MM'（台灣時間） */
  time: string;
  weekday: IsoWeekday;
}

/** timestamptz（ISO 字串或 Date）→ 台灣日期、時刻、星期；無法解析回傳 null */
export function toTaipei(value: string | Date): TaipeiDateTime | null {
  if (typeof value === 'string' && isDateOnly(value)) return null; // 全天性日期不該當時刻處理
  const t = typeof value === 'string' ? Date.parse(value) : value.getTime();
  if (Number.isNaN(t)) return null;
  const local = new Date(t + TAIPEI_OFFSET_MS);
  const date = `${local.getUTCFullYear()}-${String(local.getUTCMonth() + 1).padStart(2, '0')}-${String(local.getUTCDate()).padStart(2, '0')}`;
  const time = `${String(local.getUTCHours()).padStart(2, '0')}:${String(local.getUTCMinutes()).padStart(2, '0')}`;
  const js = local.getUTCDay();
  return { date, time, weekday: (js === 0 ? 7 : js) as IsoWeekday };
}

/** 現在的台灣日期 'YYYY-MM-DD' */
export function taipeiToday(now: Date): string {
  return (toTaipei(now) as TaipeiDateTime).date;
}

/**
 * timestamptz → 「2026/12/10（四）17:00」（台灣時間）。
 * `short`：省略年份（「12/10（四）17:00」），適合同一年內的截止時刻。
 */
export function formatTaipeiDateTime(iso: string | null | undefined, opts: { short?: boolean } = {}): string {
  if (!iso) return '—';
  const p = toTaipei(iso);
  if (!p) return iso;
  const { y, m, d } = parseDateOnly(p.date);
  const day = opts.short ? `${m}/${d}` : `${y}/${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}`;
  return `${day}（${WEEKDAY_SHORT[p.weekday]}）${p.time}`;
}

/**
 * timestamptz → 「2026/12/10」（台灣日期；DESIGN.md 的日期格式）。畫面上的「確認日期」用這個：
 * 直接顯示 formatDateTw 的 'YYYY-MM-DD'，會和同一張卡片的「擷取日期 2026/11/18」寫成兩種樣子。
 * 全天性日期字串只換格式（不當時刻解析）；沒有是「—」；看不懂原樣回傳（與 formatTaipeiDateTime 相同）。
 */
export function formatTaipeiDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  if (isDateOnly(iso)) return formatDate(iso);
  const p = toTaipei(iso);
  return p ? formatDate(p.date) : iso;
}

/** 距離某時刻還有幾個「台灣日曆天」（今天＝0、明天＝1、已過去為負） */
export function taipeiDaysUntil(iso: string, now: Date): number | null {
  const target = toTaipei(iso);
  if (!target) return null;
  return diffDays(taipeiToday(now), target.date);
}

/** 該時刻是否已經過去 */
export function isPast(iso: string, now: Date): boolean {
  const t = Date.parse(iso);
  return !Number.isNaN(t) && t <= now.getTime();
}

/**
 * 報名截止文字（APP_SPEC §4.4）：
 * 「12/15（一）17:00 截止，還剩 5 天」「…截止，今天截止」「…（已截止）」。
 * 跨年時顯示年份。
 */
export function formatDeadline(iso: string, now: Date): string {
  const target = toTaipei(iso);
  if (!target) return iso;
  const sameYear = target.date.slice(0, 4) === taipeiToday(now).slice(0, 4);
  const when = `${formatTaipeiDateTime(iso, { short: sameYear })} 截止`;
  if (isPast(iso, now)) return `${when}（已截止）`;
  const days = taipeiDaysUntil(iso, now) ?? 0;
  if (days <= 0) return `${when}，今天截止`;
  return `${when}，還剩 ${days} 天`;
}
