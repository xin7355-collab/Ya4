/**
 * 日期、時刻的寬鬆輸入解析（純函式）：招商表單用，之後活動、廟會的表單也用同一套。
 *
 * iPhone 中文鍵盤與從公告複製來的字五花八門：全形數字、民國年、「12月30日（三）」、「下午5時止」。
 * 這裡全部轉成固定格式（'YYYY-MM-DD'、'HH:MM'）再送；伺服器只收固定格式，看不懂的字不會被猜成別的值。
 * - 日期不經 new Date('YYYY-MM-DD')（CLAUDE.md §5.1，會被當 UTC 午夜）：用 Date.UTC 拆欄位檢查日期存不存在
 *   （2/30、平年的 2/29 擋下）。
 * - 年份 2000–2099（與伺服器 private.parse_taipei_date 相同，擋掉打錯的年份）。2～3 位數的年份當民國年
 *   （115 → 2026；公告幾乎都寫民國年）。
 * - 沒寫年份就取離今天最近的那一年（12/3 打「1/10」→ 明年 1/10），並回傳 yearInferred，
 *   畫面把完整日期寫出來讓人確認（猜錯一年就是差一整年，不能默默猜）。
 * - 時刻一律 24 小時制 'HH:MM'；「下午5時」「晚上7點半」「5:30pm」轉成 17:00、19:30、17:30。
 *   「上午12時」「晚上12點」這種常被誤會的寫法不猜，請人改寫。
 * - 24:00 不收：截止時間「24:00」常被誤會是隔天，請寫 23:59。營業時段把 24:00 當 00:00
 *   （sessionInput.parseTimeInput，半夜收攤）；截止時間若也這樣轉，會提早一整天截止。
 */
import { diffDays, formatShortDate } from '@/lib/datetime';
import { toHalfWidth } from '@/lib/halfWidth';

export const YEAR_MIN = 2000;
export const YEAR_MAX = 2099;
/** 民國年換西元 */
const ROC_OFFSET = 1911;

export type DateParse =
  | { ok: true; value: string | null; yearInferred: boolean }
  | { ok: false; error: string };

export type ClockParse = { ok: true; value: string | null } | { ok: false; error: string };

export const DATE_FORMAT_ERROR = '看不懂，請寫成 2026/12/30 這樣（民國年 115/12/30 也可以）';
export const CLOCK_FORMAT_ERROR = '看不懂，請寫成 17:00 這樣（24 小時制）';

const pad2 = (n: number) => String(n).padStart(2, '0');

function ymd(y: number, m: number, d: number): string {
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

/** 這一天存不存在（Date.UTC 會把 2/30 進位成 3/2，進位了就是不存在） */
function isValidYmd(y: number, m: number, d: number): boolean {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/** 沒寫年份：去年、今年、明年裡離今天最近、而且有這一天的那一年；一樣近取較晚的（截止日多半在未來） */
function inferYear(m: number, d: number, today: string): number | null {
  const y0 = Number(today.slice(0, 4));
  let best: { y: number; dist: number } | null = null;
  for (const y of [y0 - 1, y0, y0 + 1]) {
    if (!isValidYmd(y, m, d)) continue;
    const dist = Math.abs(diffDays(today, ymd(y, m, d)));
    if (best === null || dist <= best.dist) best = { y, dist };
  }
  return best?.y ?? null;
}

const DATE_FULL_RE = /^(\d{2,4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?$/;
const DATE_MONTH_DAY_RE = /^(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?$/;
/** 公告常帶的星期：「（三）」「(星期三)」「週三」 */
const WEEKDAY_SUFFIX_RE = /\s*(?:\(\s*(?:星期|週|周)?[一二三四五六日天]\s*\)|(?:星期|週|周)[一二三四五六日天])$/;
/** 「12/30止」「1/5起」「12/30前」 */
const DATE_SUFFIX_RE = /\s*(?:以前|之前|為止|前|止|起)$/;

/**
 * 日期輸入 → 'YYYY-MM-DD'。空白＝沒有填（null）。
 * 接受：2026/12/30、2026-12-30、2026.12.30、2026年12月30日、115/12/30、民國115年12月30日、
 * 12/30、12月30日（沒寫年份，見 inferYear）、全形數字、尾巴的「（三）」「止」「起」。
 * @param today 台灣今天 'YYYY-MM-DD'（推算沒寫年份的日期用）
 */
export function parseDateInput(raw: string, today: string): DateParse {
  const s = toHalfWidth(raw)
    .trim()
    .replace(/^(?:中華)?民國\s*/, '')
    .replace(DATE_SUFFIX_RE, '')
    .replace(WEEKDAY_SUFFIX_RE, '')
    .trim();
  if (!s) {
    return raw.trim() ? { ok: false, error: DATE_FORMAT_ERROR } : { ok: true, value: null, yearInferred: false };
  }
  let y: number | null;
  let m: number;
  let d: number;
  let yearInferred = false;
  let match: RegExpExecArray | null;
  if ((match = DATE_FULL_RE.exec(s))) {
    const yy = match[1] as string;
    y = Number(yy) + (yy.length === 4 ? 0 : ROC_OFFSET);
    m = Number(match[2]);
    d = Number(match[3]);
  } else if ((match = DATE_MONTH_DAY_RE.exec(s))) {
    y = null;
    m = Number(match[1]);
    d = Number(match[2]);
  } else {
    return { ok: false, error: DATE_FORMAT_ERROR };
  }
  if (m < 1 || m > 12) return { ok: false, error: '月份要在 1–12 之間' };
  if (d < 1 || d > 31) return { ok: false, error: `沒有這一天（${m} 月 ${d} 日）` };
  if (y === null) {
    y = inferYear(m, d, today);
    if (y === null) return { ok: false, error: `沒有這一天（${m} 月 ${d} 日）` };
    yearInferred = true;
  }
  if (y < YEAR_MIN || y > YEAR_MAX) {
    return { ok: false, error: '年份不對：請寫西元（2026/12/30）或民國（115/12/30）' };
  }
  if (!isValidYmd(y, m, d)) return { ok: false, error: `沒有這一天（${y} 年 ${m} 月 ${d} 日）` };
  return { ok: true, value: ymd(y, m, d), yearInferred };
}

/**
 * 日期格底下的說明：「＝ 2027/1/10（日）」，沒寫年份時加「（沒寫年份，當成 2027 年）」；看不懂或空白回傳 null。
 * 猜錯一年就差一整年：整理後的完整日期一定要寫出來讓人確認。
 */
export function dateParseHint(p: DateParse): string | null {
  if (!p.ok || !p.value) return null;
  const year = p.value.slice(0, 4);
  return `＝ ${year}/${formatShortDate(p.value)}${p.yearInferred ? `（沒寫年份，當成 ${year} 年）` : ''}`;
}

/** 「下午5時」的時段 → 24 小時制的小時；不合理的組合（上午12時、晚上3點）回傳 null，請人改寫 */
function hourWithPeriod(period: string, h: number): number | null {
  switch (period) {
    case '凌晨':
      return h <= 5 ? h : null;
    case '早上':
    case '上午':
    case 'am':
      return h <= 11 ? h : null;
    case '中午':
      return h === 11 || h === 12 ? h : h === 1 || h === 2 ? h + 12 : null;
    case '下午':
    case 'pm':
      // 「下午17時」也有人寫：已經是 24 小時制就照用
      return h === 12 || (h >= 13 && h <= 23) ? h : h >= 1 && h <= 11 ? h + 12 : null;
    case '傍晚':
      return h >= 4 && h <= 7 ? h + 12 : h >= 16 && h <= 19 ? h : null;
    case '晚上':
    case '晚間':
      return h >= 6 && h <= 11 ? h + 12 : h >= 18 && h <= 23 ? h : null;
    default:
      return null;
  }
}

const PERIOD_PREFIX_RE = /^(凌晨|早上|上午|中午|下午|傍晚|晚上|晚間)/;
const AMPM_SUFFIX_RE = /(am|pm|a\.m\.|p\.m\.)$/i;
/** 「17時」「17點30分」「5點半」 */
const CLOCK_CHINESE_RE = /^(\d{1,2})[時點](?:(\d{1,2})分?|(半))?$/;

/**
 * 時刻輸入 → 'HH:MM'（24 小時制）。空白＝沒有填（null）。
 * 接受：17:00、17.00、1700、17、17時、17點30分、下午5時、下午5點半、晚上7:30、中午12點、5:30pm、
 * 全形數字、尾巴的「前」「止」（「17:00前」＝17:00 截止）。不接受 24:00（見檔頭）。
 */
export function parseClockInput(raw: string): ClockParse {
  let s = toHalfWidth(raw)
    .trim()
    .replace(/\s+/g, '')
    .replace(/(?:以前|之前|為止|截止|前|止)$/, '');
  if (!s) return raw.trim() ? { ok: false, error: CLOCK_FORMAT_ERROR } : { ok: true, value: null };

  let period: string | null = null;
  const pre = PERIOD_PREFIX_RE.exec(s);
  if (pre) {
    period = pre[1] as string;
    s = s.slice(period.length);
  } else {
    const post = AMPM_SUFFIX_RE.exec(s);
    if (post) {
      period = (post[1] as string).toLowerCase().startsWith('a') ? 'am' : 'pm';
      s = s.slice(0, s.length - (post[1] as string).length);
    }
  }

  let h: number;
  let m: number;
  let match: RegExpExecArray | null;
  if ((match = /^(\d{1,2})[:.](\d{2})$/.exec(s))) {
    h = Number(match[1]);
    m = Number(match[2]);
  } else if ((match = CLOCK_CHINESE_RE.exec(s))) {
    h = Number(match[1]);
    m = match[3] ? 30 : match[2] ? Number(match[2]) : 0;
  } else if ((match = /^(\d{1,2})$/.exec(s))) {
    h = Number(match[1]);
    m = 0;
  } else if ((match = /^(\d{1,2})(\d{2})$/.exec(s))) {
    h = Number(match[1]);
    m = Number(match[2]);
  } else {
    return { ok: false, error: CLOCK_FORMAT_ERROR };
  }

  if (period !== null) {
    const hh = hourWithPeriod(period, h);
    if (hh === null) return { ok: false, error: '這個時間容易誤會，請寫成 24 小時制（例：中午 12:00、晚上 23:00）' };
    h = hh;
  }
  if (h === 24 && m === 0) return { ok: false, error: '沒有 24:00：當天最後一刻請寫 23:59' };
  if (h > 23 || m > 59) return { ok: false, error: CLOCK_FORMAT_ERROR };
  return { ok: true, value: `${pad2(h)}:${pad2(m)}` };
}

/** 台灣日期＋時刻 → ISO 字串（含 +08:00，Date.parse 在 Hermes／瀏覽器結果一致） */
export function taipeiDateTimeIso(date: string, time: string): string {
  return `${date}T${time}:00+08:00`;
}
