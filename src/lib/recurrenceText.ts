/**
 * 營業日文字 → 資料庫格式（CSV 匯入「營業日」欄用；純函式）。
 *
 * 一定讀得回 CSV 匯出檔的寫法（schedule.ts formatRecurrence 的輸出：每週六、日／週一至週五／每天／
 * 每天（週一公休）／農曆每月初一、十五／不定期（說明）／營業日未提供），匯出 → 在試算表改 → 匯入才不會整欄看不懂；
 * 另外收手打常見的寫法（星期／禮拜／周、六日、平日、週末、週一公休、初一十五、不詳）。
 *
 * 會讓人誤會的寫法一律回錯誤（附可以怎麼寫），不猜：
 * - 「1-5」：週一到週五？每月 1 到 5 號？（數字只在有寫「週」時當星期）
 * - 國定假日、連假、每月幾號、每月第幾個週六：資料庫只能存星期、農曆日或不定期
 * - 時間寫在營業日欄（17:00、晚上）
 * - 空白：可能是漏填。真的不知道要寫「未提供」，才分得出「還沒查到」和「忘了填」
 *
 * 輸出與伺服器 private.normalize_recurrence 的固定寫法相同（排序、去重、7 天＝每天），
 * 預覽看到的就是會存的，重複檢查（伺服器比對整理後的營業日）也才比得到。
 * 不定期的說明照原文保留（不轉半形）：伺服器比對重複時說明要一字不差，轉了就比不到已經有的時段。
 */
import { charCount } from '@/lib/adminVenue';
import { toHalfWidth } from '@/lib/halfWidth';
import { hasLineBreakOrControl } from '@/lib/importCsvShared';
import type { IsoWeekday, Recurrence } from '@/types/domain';

/** 送給伺服器的營業日（資料庫格式；比表單多一種「每天，某幾天公休」） */
export type ImportRecurrence =
  | { kind: 'weekly'; byday: IsoWeekday[] }
  | { kind: 'daily'; except_byday?: IsoWeekday[] }
  | { kind: 'lunar_monthly'; days: number[] }
  | { kind: 'irregular'; note: string }
  | { kind: 'unknown' };

export type RecurrenceTextResult = { ok: true; value: ImportRecurrence } | { ok: false; error: string };

/** 與表單、伺服器相同的上限 */
export const IRREGULAR_NOTE_MAX = 100;

const EXAMPLES = '每週六、日／週一至週五／每天／每天（週一公休）／農曆每月初一、十五／不定期（依公告）';

const MISSING_ERROR = `缺少營業日（例：${EXAMPLES}；還不知道哪幾天就寫「未提供」）`;
const LINE_BREAK_ERROR = '營業日不能有換行';
const TIME_ERROR = '營業日這一欄只寫哪幾天；時間請寫在「開始時間」「結束時間」欄';
const MONTHLY_ERROR =
  '「每月幾號」「每月第幾個週六」這類寫法沒辦法存成固定營業日：可以寫成「不定期（每月第一個週六）」；如果是農曆，請寫「農曆每月十五」';
const HOLIDAY_ERROR = '國定假日、連假這類日子沒辦法存成營業日（只能存星期）：營業日寫星期就好，其他情況寫在「備註」';
const MIXED_ERROR = '一個時段只能有一種營業日（每週固定星期、農曆固定日、不定期三選一）；兩種都有請分成兩列';
const ALL_CLOSED_ERROR = '每天都公休等於沒有營業，請確認營業日';
const IRREGULAR_NOTE_ERROR = '不定期的時段請在括號裡寫一句說明，例：不定期（依廟方公告）';

/** 錯誤訊息裡引用使用者寫的字：太長只留前面（訊息會整段顯示在窄的手機畫面上） */
function clip(s: string, max = 20): string {
  const chars = Array.from(s);
  return chars.length > max ? `${chars.slice(0, max).join('')}…` : s;
}

function sortedDays<T extends number>(set: Iterable<T>): T[] {
  return Array.from(new Set(set)).sort((a, b) => a - b);
}

// ---------------------------------------------------------------------------
// 不定期：用原文解析（說明不轉半形）
// ---------------------------------------------------------------------------

const IRREGULAR_RE = /^(?:不定期|不固定)([\s\S]*)$/;

function parseIrregular(original: string): RecurrenceTextResult | null {
  const m = IRREGULAR_RE.exec(original);
  if (!m) return null;
  let note = (m[1] ?? '').trim();
  if (/^[（(]/.test(note) && /[）)]$/.test(note)) {
    // 匯出的寫法是「不定期（說明）」：拿掉第一個左括號和最後一個右括號，說明裡的括號照留，
    // 正好是 formatRecurrence 的反向（說明本身有括號也讀得回一樣的字）
    note = note.slice(1, -1).trim();
  } else {
    note = note.replace(/^[:：,，、;；\-－—–~～]+/, '').trim();
  }
  if (!note) return { ok: false, error: IRREGULAR_NOTE_ERROR };
  const n = charCount(note);
  if (n > IRREGULAR_NOTE_MAX) {
    return { ok: false, error: `不定期的說明最多 ${IRREGULAR_NOTE_MAX} 字（現在 ${n} 字）` };
  }
  return { ok: true, value: { kind: 'irregular', note } };
}

/** 還沒查到哪幾天（整格就是這個意思才算；匯出的寫法是「營業日未提供」） */
const UNKNOWN_RE = /^(?:營業日)?(?:未提供|未知|不知道|還不知道|不詳|不明|待查)$/;

// ---------------------------------------------------------------------------
// 星期
// ---------------------------------------------------------------------------

const DAY_OF: Readonly<Record<string, IsoWeekday>> = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  日: 7,
  天: 7,
  '1': 1,
  '2': 2,
  '3': 3,
  '4': 4,
  '5': 5,
  '6': 6,
  '7': 7,
};

/** 一段裡的幾種寫法：「一至五」（可以跨週：五至一）、「六日」「一三五」 */
const DAY_CHARS = '[一二三四五六日天1-7]';
const RANGE_RE = new RegExp(`^(${DAY_CHARS})(?:至|到|~|〜|-|–|—)(${DAY_CHARS})$`);
const RUN_RE = new RegExp(`^${DAY_CHARS}+$`);
/** 幾段之間的分隔 */
const LIST_SEP_RE = /[、,;/&+和及與跟]/;

/** 整段就是一個詞的寫法 */
const SPECIAL_DAYS: ReadonlyMap<string, readonly IsoWeekday[]> = new Map([
  ['平日', [1, 2, 3, 4, 5]],
  ['週間', [1, 2, 3, 4, 5]],
  ['工作日', [1, 2, 3, 4, 5]],
  ['週末', [6, 7]],
  ['假日', [6, 7]],
  ['例假日', [6, 7]],
  ['週休二日', [6, 7]],
]);

/**
 * 星期清單（已轉半形、去空白、星期／禮拜／周都換成「週」）→ 排好的星期；看不懂回傳 null。
 * digitsAllowed：數字只在整個欄位有寫「週」時當星期（「1-5」可能是每月 1 到 5 號）。
 */
function parseWeekdayList(s: string, digitsAllowed: boolean): IsoWeekday[] | null {
  const days = new Set<IsoWeekday>();
  for (const raw of s.split(LIST_SEP_RE)) {
    if (!raw) continue; // 「週一、、週三」多打的分隔
    const seg = raw.replace(/^(?:每逢|每|逢)/, '');
    const special = SPECIAL_DAYS.get(seg);
    if (special) {
      special.forEach((d) => days.add(d));
      continue;
    }
    const t = seg.replace(/週/g, '');
    if (!t) return null; // 只有「每週」
    const hasDigit = /\d/.test(t);
    if (hasDigit && !digitsAllowed) return null;
    const range = RANGE_RE.exec(t);
    if (range) {
      const from = DAY_OF[range[1]];
      const to = DAY_OF[range[2]];
      // 可以跨週（週五至週一＝五、六、日、一）；最多走 7 步
      for (let d = from, i = 0; i < 7; i += 1, d = ((d % 7) + 1) as IsoWeekday) {
        days.add(d);
        if (d === to) break;
      }
      continue;
    }
    // 數字連在一起（「週12」）多半是打錯，不當成週一、週二
    if (RUN_RE.test(t) && !(hasDigit && t.length > 1)) {
      for (const ch of t) days.add(DAY_OF[ch]);
      continue;
    }
    return null;
  }
  return days.size > 0 ? sortedDays(days) : null;
}

// ---------------------------------------------------------------------------
// 每天、每天（某幾天公休）
// ---------------------------------------------------------------------------

const DAILY_WORDS: ReadonlySet<string> = new Set([
  '每天',
  '每日',
  '天天',
  '日日',
  '全年無休',
  '無休',
  '全週',
  '每週七天',
  '一週七天',
]);

/** 公休日的幾種寫法（第 1 組是公休的星期）；前面可以有「每天」 */
const EXCEPT_RES: readonly RegExp[] = [
  /^(?:每天|每日|天天)?[(,:]?(.+?)(?:公休|休市|休息|休)\)?$/, // 每天（週一公休）、週一休息
  /^(?:每天|每日|天天)?[(,:]?(?:公休|休市|休息)日?:?(.+?)\)?$/, // 公休：週一、每天（公休日週一）
  /^(?:每天|每日|天天)?[(,:]?除了?(.+?)(?:以外|之外|外)?\)?$/, // 每天（除週一）、除了週一以外
  /^(?:每天|每日|天天)?[(,:]?(.+?)除外\)?$/, // 週一除外
];

function parseDailyExcept(s: string): RecurrenceTextResult | null {
  for (const re of EXCEPT_RES) {
    const m = re.exec(s);
    if (!m) continue;
    const part = m[1] ?? '';
    const days = parseWeekdayList(part, s.includes('週'));
    if (!days) return { ok: false, error: `公休日「${clip(part)}」看不懂，例：每天（週一公休）、每天（週一、三公休）` };
    if (days.length >= 7) return { ok: false, error: ALL_CLOSED_ERROR };
    return { ok: true, value: { kind: 'daily', except_byday: days } };
  }
  return null;
}

// ---------------------------------------------------------------------------
// 農曆
// ---------------------------------------------------------------------------

const ZH_DIGIT: Readonly<Record<string, number>> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };

/**
 * 一個農曆日：初一…初十、十一…十九（十＝10）、二十／廿…廿九、三十、單一中文數字、阿拉伯數字，
 * 後面可以有「日」「號」。中間不一定有分隔（「初一十五」）：每次從頭比對最長的寫法。
 */
const LUNAR_TOKEN_RE =
  /^(?:初(十|[一二三四五六七八九])|(三十)|(?:二十|廿)([一二三四五六七八九])?|十([一二三四五六七八九])?|([一二三四五六七八九])|(\d+))(?:日|號|号)?/;
const LUNAR_SEP_RE = /^[、,;/&+和及與跟]/;

function lunarValue(m: RegExpExecArray): number {
  if (m[1]) return ZH_DIGIT[m[1]] ?? 0; // 初X
  if (m[2]) return 30;
  if (m[0].startsWith('二十') || m[0].startsWith('廿')) return 20 + (m[3] ? (ZH_DIGIT[m[3]] ?? 0) : 0);
  if (m[0].startsWith('十')) return 10 + (m[4] ? (ZH_DIGIT[m[4]] ?? 0) : 0);
  if (m[5]) return ZH_DIGIT[m[5]] ?? 0;
  return Number(m[6]);
}

function parseLunar(s: string): RecurrenceTextResult {
  if (s.includes('週')) return { ok: false, error: MIXED_ERROR };
  let rest = s.replace(/農曆|陰曆|舊曆|[()]/g, '').replace(/^(?:每個月|每月|每逢|逢|每)/, '');
  const shown = rest;
  const days = new Set<number>();
  while (rest) {
    if (LUNAR_SEP_RE.test(rest)) {
      rest = rest.slice(1);
      continue;
    }
    const m = LUNAR_TOKEN_RE.exec(rest);
    if (!m) return { ok: false, error: `農曆日「${clip(shown)}」看不懂，請一天一天列出，例：農曆每月初一、十五` };
    const d = lunarValue(m);
    if (!Number.isInteger(d) || d < 1 || d > 30) return { ok: false, error: `農曆日只有初一到三十（「${m[0]}」不行）` };
    days.add(d);
    rest = rest.slice(m[0].length);
  }
  if (days.size === 0) return { ok: false, error: '請寫農曆每月的哪幾天，例：農曆每月初一、十五' };
  return { ok: true, value: { kind: 'lunar_monthly', days: sortedDays(days) } };
}

// ---------------------------------------------------------------------------
// 進入點
// ---------------------------------------------------------------------------

const TIME_RE = /\d{1,2}:\d{2}|\d+[點時]|上午|下午|早上|晚上|凌晨|中午|傍晚|半夜/;
const LUNAR_HINT_RE = /農曆|陰曆|舊曆|^(?:每個?月)?初[一二三四五六七八九十]/;
const MONTHLY_RE = /每個?月|[號号]|\d日/;
const HOLIDAY_RE = /國定|連假|節日|節慶|寒暑假|颱風|雨天/;

/** 營業日欄位 → 資料庫格式或白話的錯誤 */
export function parseRecurrenceText(raw: string): RecurrenceTextResult {
  const original = raw.trim();
  if (!original) return { ok: false, error: MISSING_ERROR };
  if (hasLineBreakOrControl(original)) return { ok: false, error: LINE_BREAK_ERROR };

  const irregular = parseIrregular(original);
  if (irregular) return irregular;

  // 其他寫法：轉半形、去空白、星期／禮拜／周／「拜一」都換成「週」，結尾的「營業」不影響
  const s = toHalfWidth(original)
    .replace(/\s+/g, '')
    .replace(/禮拜|星期|周|拜(?=[一二三四五六日天])/g, '週')
    .replace(/(?:營業|開市)$/, '');
  const unreadable: RecurrenceTextResult = {
    ok: false,
    error: `營業日「${clip(original)}」看不懂。可以寫：${EXAMPLES}`,
  };
  if (!s) return unreadable;

  if (UNKNOWN_RE.test(s)) return { ok: true, value: { kind: 'unknown' } };
  if (TIME_RE.test(s)) return { ok: false, error: TIME_ERROR };
  if (LUNAR_HINT_RE.test(s)) return parseLunar(s);
  if (MONTHLY_RE.test(s)) return { ok: false, error: MONTHLY_ERROR };
  if (DAILY_WORDS.has(s)) return { ok: true, value: { kind: 'daily' } };
  if (HOLIDAY_RE.test(s)) return { ok: false, error: HOLIDAY_ERROR };

  const daily = parseDailyExcept(s);
  if (daily) return daily;

  const days = parseWeekdayList(s, s.includes('週'));
  if (!days) return unreadable;
  if (days.length === 7) return { ok: true, value: { kind: 'daily' } };
  return { ok: true, value: { kind: 'weekly', byday: days } };
}

/** 解析結果 → 顯示用的營業日：預覽和場地頁、CSV 匯出用同一套寫法（schedule.ts） */
export function toRecurrence(value: ImportRecurrence): Recurrence {
  return value.kind === 'daily' ? { kind: 'daily', exceptByday: value.except_byday } : value;
}
