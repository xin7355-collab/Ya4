/**
 * 例外休市（venue_closures：春節、颱風、整修…）怎麼給攤販看。APP_SPEC §4.4 營業時段模組：
 * 「未來 60 天內的休市：1/25–2/2 春節休市」。純函式，jest：__tests__/closures.test.ts。
 *
 * - 只列和「今天起 60 天」重疊的休市（正在休市的也列）：已經結束的是紀錄；太遠的（明年春節）先不列。
 * - 日期寫「2/5（五）–2/9（二）」，不是今年的寫「2027/02/05（五）–02/09（二）」（formatNearDate，與報名截止同一種寫法；
 *   同一年的年份只寫一次：手機上一行放得下，要看的月日也不會被兩個年份夾在中間）；
 *   資料庫的結束日不含，畫面寫最後一天。只有一天寫一個日期；沒有結束日「2/5（五）起 整修休市，恢復日期未定」。
 * - VoiceOver 念「春節休市，2027 年 2 月 5 日到 2027 年 2 月 9 日」：「2/5（五）」念出來是數字與斜線，聽不出是日期
 *   （同可信度徽章，formatSpokenDate）。
 * - 今天在休市期間：場地頁不標「營業中／非營業時間」，改標「今天休市」（schedule.ts 的 sessionOpenStatus、venueOpenStatus）。
 * - 讀不懂的期間不能當成「一直休市」：parseClosureRange 回 null，那一筆整筆不用——讀錯成一直休市，場地頁每天都會說
 *   「今天休市」，攤販就不去了。
 */
import { CLOSURE_REASONS } from '@/constants/kinds';
import { addDays, formatNearDate, formatSpokenDate, isDateOnly, type Period, periodsOverlap } from '@/lib/datetime';
import type { VenueClosure } from '@/types/domain';

/** 場地頁列出今天起幾天內的休市（APP_SPEC §4.4） */
export const CLOSURE_WINDOW_DAYS = 60;

const RANGE_RE = /^([[(])(\d{4}-\d{2}-\d{2}|-infinity)?,(\d{4}-\d{2}-\d{2}|infinity)?([\])])$/;

/**
 * PostgREST 輸出的 daterange 文字（「[2027-02-05,2027-02-10)」「[2027-02-05,)」「(,2027-02-10)」）→ 期間 [from, until)。
 * 與 supabaseMappers.parseDateRange 不同：讀不懂（格式不對、"empty"、開始不早於結束）回 null，不是「沒有開始日也沒有結束日」。
 * daterange 都會被正規化成 [)，但 ( 與 ] 也照意思換算（開始日不含就加一天、結束日含就加一天），不靠這個假設。
 * 開始日 -infinity、結束日 infinity 與沒寫一樣（直接寫 SQL 的 daterange('2027-02-05', 'infinity') 會輸出
 * 「[2027-02-05,infinity)」：當成讀不懂的話，這筆「恢復日期未定」的休市整筆不見，場地頁照樣說營業中）。
 */
export function parseClosureRange(v: unknown): Period | null {
  if (typeof v !== 'string') return null;
  const m = RANGE_RE.exec(v.trim());
  if (!m) return null;
  const [, lowerBracket, rawLower, rawUpper, upperBracket] = m;
  const lower = rawLower === '-infinity' ? undefined : rawLower;
  const upper = rawUpper === 'infinity' ? undefined : rawUpper;
  if ((lower && !isRealDate(lower)) || (upper && !isRealDate(upper))) return null;
  const from = lower ? (lowerBracket === '(' ? addDays(lower, 1) : lower) : null;
  const until = upper ? (upperBracket === ']' ? addDays(upper, 1) : upper) : null;
  if (from !== null && until !== null && from >= until) return null;
  return { from, until };
}

/** 2027-02-30、2027-13-01 這種不存在的日期：addDays 會進位成別的日子，換算前後不一樣就是讀不懂 */
function isRealDate(date: string): boolean {
  return isDateOnly(date) && addDays(date, 0) === date;
}

/** null（沒有開始日）排最前面：已經在休市、不知道從哪天開始的，比之後才開始的先講 */
function compareFrom(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  return a < b ? -1 : 1;
}

/** null（沒有結束日）排後面 */
function compareUntil(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a < b ? -1 : 1;
}

/** 休市的先後：依開始日、再依結束日（與資料庫 order by during 相同：沒有開始日的最前面、沒有結束日的排後面） */
export function compareClosurePeriods(a: Period, b: Period): number {
  return compareFrom(a.from, b.from) || compareUntil(a.until, b.until);
}

/** 這段休市在場地頁顯不顯示：和「今天起 60 天」重疊（正在休市的也算） */
export function isClosureInWindow(c: Period, today: string): boolean {
  return periodsOverlap(c, { from: today, until: addDays(today, CLOSURE_WINDOW_DAYS) });
}

/** 場地頁要列的休市：和「今天起 60 天」重疊的（正在休市的也算），依開始日、結束日排序 */
export function upcomingClosures<T extends Period>(closures: readonly T[], today: string): T[] {
  return closures.filter((c) => isClosureInWindow(c, today)).sort(compareClosurePeriods);
}

export interface ClosureLine {
  id: string;
  /** 「2/5（五）–2/9（二） 春節休市」 */
  text: string;
  /**
   * text 照可以換行的地方切開：「2/5（五）–」「2/9（二） 」「春節休市」，接起來就是 text。中文每個字後面都能換行，整句畫成
   * 一段的話，手機上放不下時會變成「春節休」「市」兩行；畫面把每一塊當成一個整體換行（ClosureLineText）。
   */
  parts: readonly string[];
  /** 公開說明（純文字）；沒有或只有空白是 null */
  note: string | null;
  /** VoiceOver 只念哪幾天、什麼原因（說明改在最後寫一次時用，sharedClosureNote）：「春節休市，2027 年 2 月 5 日到 2027 年 2 月 9 日」 */
  spoken: string;
  /** VoiceOver 一次念完：「春節休市，2027 年 2 月 5 日到 2027 年 2 月 9 日，除夕到初四休市」 */
  accessibilityLabel: string;
}

/** 場地頁「近期休市」的每一行（today：台灣日期，與營業時段用同一個） */
export function closureLines(closures: readonly VenueClosure[], today: string): ClosureLine[] {
  return upcomingClosures(closures, today).map((c) => closureLine(c, today));
}

/**
 * 一段休市的寫法（場地頁、管理頁清單、新增休市的預覽與成功畫面、取消的確認對話框共用，攤販與管理員看到同一種寫法）。
 * 不看 60 天：要不要列由呼叫的人決定。
 */
export function closureLine(c: Pick<VenueClosure, 'id' | 'from' | 'until' | 'reason' | 'note'>, today: string): ClosureLine {
  // 資料庫是 enum，但讀回來沒有逐一檢查：認不得的原因當成「其他」，寫「休市」
  const reason = (CLOSURE_REASONS[c.reason] ?? CLOSURE_REASONS.other).label;
  const last = c.until !== null ? addDays(c.until, -1) : null;
  const note = c.note?.trim() || null;
  const spoken = spokenText(reason, c.from, last);
  const text = shownText(reason, c.from, last, today);
  return {
    id: c.id,
    text,
    parts: text.match(/[^– ]+[– ]?/g) ?? [text],
    note,
    spoken,
    accessibilityLabel: note === null ? spoken : `${spoken}，${note}`,
  };
}

/**
 * 兩段以上的休市說明一字不差時，回傳那句說明（畫面只在全部日期後面寫一次），否則 null（每一段自己寫）。
 * 市場處公布整年的休市日，60 天內就有五、六段、每段都是同一句說明：每段都寫，手機上是好幾句一模一樣的字，攤販要的
 * 日期反而要用找的，VoiceOver 也把同一句念五、六遍。
 * 只要有一段不同或沒寫就不合併：寫成「都適用」會把一段的說明套到別的日子上（與攤位費備註同一個做法，fee.ts sharedPlanNote）。
 */
export function sharedClosureNote(lines: readonly Pick<ClosureLine, 'note'>[]): string | null {
  const notes = lines.map((l) => l.note);
  return notes.length > 1 && notes.every((n) => n === notes[0]) ? notes[0] : null;
}

/** 「說明（以上 5 段都適用）：臺北市市場處公布的…」：緊接在日期後面，不寫會看成只有最後一段是這樣 */
export function sharedClosureNoteText(note: string, count: number): string {
  return `說明（以上 ${count} 段都適用）：${note}`;
}

function shownText(reason: string, from: string | null, last: string | null, today: string): string {
  const day = (date: string) => formatNearDate(date, today);
  if (from !== null && last !== null) {
    if (from === last) return `${day(from)} ${reason}`;
    const year = from.slice(0, 4);
    const lastDay = last.startsWith(year) ? day(last).replace(`${year}/`, '') : day(last);
    return `${day(from)}–${lastDay} ${reason}`;
  }
  if (from !== null) return `${day(from)}起 ${reason}，恢復日期未定`;
  if (last !== null) return `${reason}到 ${day(last)}為止`;
  return `${reason}，恢復日期未定`;
}

function spokenText(reason: string, from: string | null, last: string | null): string {
  if (from !== null && last !== null) {
    return from === last
      ? `${reason}，${formatSpokenDate(from)}`
      : `${reason}，${formatSpokenDate(from)}到 ${formatSpokenDate(last)}`;
  }
  if (from !== null) return `${reason}，${formatSpokenDate(from)}起，恢復日期未定`;
  if (last !== null) return `${reason}，到 ${formatSpokenDate(last)}為止`;
  return `${reason}，恢復日期未定`;
}
