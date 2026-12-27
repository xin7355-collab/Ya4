/**
 * 春節（除夕到初五）：沒有公告的場地，不能照平常時段說「營業中」（APP_SPEC §4.4、§4.5）。純函式，jest：__tests__/newYear.test.ts。
 *
 * 為什麼：2026-12-27 把時鐘撥到 2027 年大年初一看，1,160 個公開場地裡只有臺北 30 座市場登錄了春節休市，另外 380 個
 * 會照平常時段標「營業中」。過年很多市場不開、夜市改時間，看了就去的人會白跑一趟。
 *
 * - 期間是除夕到初五。照臺北市市場處公布的 2026 年春節營業時間（120 處）：初一到初五每天有 66～77 處休市，除夕 22 處，
 *   初六剩 16 處；也有 29 處每天照常營業，所以只說「請先確認」，不說休市（docs/DATA_SOURCES.md「春節是哪幾天」）。
 * - 場地頁從除夕前 30 天起，在營業時段下面提醒（那份表是除夕前 19 天公布的）；除夕到初五，「營業中／非營業時間」改標
 *   「春節請先確認」。
 * - 登錄了這次春節公告的場地（休市、或只在春節那幾天的特別營業時間）照公告走，不提醒。
 * - 找攤位從除夕前 7 天起提醒：篩「週六」最遠看到 7 天後，那天可能就是初一。
 * - 日期不標「預估」：初一是哪天由氣象署公布，不是照農曆推算的活動日期；這裡提醒的是「還沒查到公告」。
 */
import { LUNAR_NEW_YEAR_DAYS } from '@/constants/lunarNewYear';
import { addDays, formatNearRange, formatSpokenDate, type Period, periodsOverlap } from '@/lib/datetime';
import type { VenueClosure, VenueSession } from '@/types/domain';

/** 場地頁從除夕前幾天開始提醒 */
export const NEW_YEAR_NOTICE_DAYS = 30;
/** 找攤位從除夕前幾天開始提醒 */
export const NEW_YEAR_FIND_DAYS = 7;
/** 特別營業時間的起訖最多比除夕早、比初五晚幾天：公告常連小年夜、初六以後一起寫。再長的是平常的時段（一年一約） */
const SPECIAL_HOURS_MARGIN_DAYS = 14;

/** 春節期間 [除夕, 初六)：結束日不含，和 daterange 一樣 */
export interface NewYearPeriod extends Period {
  from: string;
  until: string;
}

/**
 * 今天離得最近、要提醒的那一次春節：除夕前 daysBefore 天起，到初六當天（初五晚上開市、初六凌晨才收的那一場還要看）。
 * 其他日子是 null。today：台灣日期。
 */
export function nearNewYear(today: string, daysBefore: number): NewYearPeriod | null {
  for (const firstDay of LUNAR_NEW_YEAR_DAYS) {
    const from = addDays(firstDay, -1);
    const until = addDays(firstDay, 5);
    if (today >= addDays(from, -daysBefore) && today <= until) return { from, until };
  }
  return null;
}

/** 判斷要不要提醒，需要的場地資料 */
export interface NewYearVenue {
  closures: readonly Pick<VenueClosure, 'from' | 'until' | 'reason'>[];
  sessions: readonly Pick<VenueSession, 'validFrom' | 'validUntil'>[];
}

/**
 * 這個場地這次春節要不要先確認。已經知道的就不用提醒，回 null：
 * - 登錄了這次的春節休市
 * - 登錄了只在春節那幾天的特別營業時間（起訖日期都寫了，整段落在春節前後）：公告照常營業的夜市沒有休市可以登錄
 * - 整段春節本來就在別的休市裡（整修到三月）
 */
export function newYearToConfirm({ closures, sessions }: NewYearVenue, today: string): NewYearPeriod | null {
  const p = nearNewYear(today, NEW_YEAR_NOTICE_DAYS);
  if (p === null) return null;
  const closed = closures.some(
    (c) =>
      (c.reason === 'lunar_new_year' && periodsOverlap(c, p)) ||
      ((c.from === null || c.from <= p.from) && (c.until === null || c.until >= p.until)),
  );
  const specialHours = sessions.some(
    ({ validFrom, validUntil }) =>
      validFrom !== null &&
      validUntil !== null &&
      periodsOverlap({ from: validFrom, until: validUntil }, p) &&
      validFrom >= addDays(p.from, -SPECIAL_HOURS_MARGIN_DAYS) &&
      validUntil <= addDays(p.until, SPECIAL_HOURS_MARGIN_DAYS),
  );
  return closed || specialHours ? null : p;
}

export interface NewYearNoticeText {
  title: string;
  /** 「2/5（五）–」「2/10（三）」：每一塊自己不換行（ClosureLineText） */
  parts: readonly string[];
  body: string;
  /** VoiceOver 一次念完，日期念成「2027 年 2 月 5 日」 */
  spoken: string;
}

const NEW_YEAR_EFFECT = '很多市場和夜市會休市或改時間';

/** 場地頁營業時段下面那一塊；初六起不提醒（period 還在，是給前一晚那一場用的） */
export function newYearNotice(period: NewYearPeriod | null, today: string): NewYearNoticeText | null {
  if (period === null || today >= period.until) return null;
  const last = addDays(period.until, -1);
  const body = `${NEW_YEAR_EFFECT}，有的休到初六以後。這裡還沒有這個場地這次春節的公告，去之前先問管理單位。`;
  return {
    title: '春節營業時間',
    parts: formatNearRange(period.from, last, today).match(/[^–]+–?/g) ?? [],
    body,
    spoken: `${formatSpokenDate(period.from)}到 ${formatSpokenDate(last)}，${body}`,
  };
}

/** 一句話的提醒（找攤位清單上方、分享出去的文字共用）；不用提醒、已經過了初五時是 null */
export function newYearSentence(period: NewYearPeriod | null, today: string): string | null {
  if (period === null || today >= period.until) return null;
  return `${formatNearRange(period.from, addDays(period.until, -1), today)}是春節，${NEW_YEAR_EFFECT}，去之前先問管理單位。`;
}

/** 找攤位清單上方的一句：篩星期幾是照平常的時段找，過年那幾天不準。不用提醒時是 null */
export function newYearFindNote(today: string): string | null {
  return newYearSentence(nearNewYear(today, NEW_YEAR_FIND_DAYS), today);
}
