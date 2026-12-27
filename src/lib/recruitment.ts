/**
 * 招商狀態（台灣時間）。
 *
 * 「實際狀態」與 DB `public.recruitment_effective_status(status, apply_window, deadline_at)` 相同
 * （docs/DATABASE.md §6.5；v_venue_cards.recruitment_status、find_venues 都用它）：
 *
 *   status = 'open' 且（deadline_at <= now() 或 apply_window 有上界且上界 <= taipei_today()）→ 'closed'
 *   其他狀態原樣回傳。
 *
 * 詳情頁直接讀 recruitments 原始列，必須用同一條規則，否則清單卡片顯示「已截止」、
 * 點進去卻顯示「招商中」。recruitments.status 欄位本身不會被自動改寫。
 *
 * 日期規則（CLAUDE.md §5.1）：
 * - applyUntil（daterange 上界，不含）是 'YYYY-MM-DD' 字串，直接與台灣今天字串比較，
 *   **不經** new Date('YYYY-MM-DD')（會被當 UTC 午夜，海外時區差一天）。
 * - deadlineAt 是 timestamptz（ISO 字串含時區）；萬一拿到只有日期的字串，視為「當天（台灣）整天有效」，
 *   同樣不交給 Date 解析。
 */
import { addDays, diffDays, formatNearDate, formatSpokenDate, isDateOnly, taipeiToday, toTaipei } from '@/lib/datetime';
import type { ApplyMethod, Recruitment, RecruitmentStatus, SelectionMethod, VenueCard } from '@/types/domain';

/** 報名方式（公開場地頁、管理表單共用同一套字） */
export const APPLY_METHOD_LABEL: Readonly<Record<ApplyMethod, string>> = {
  online_form: '線上表單',
  phone: '電話',
  onsite: '現場登記',
  email: '電子郵件',
  line: 'LINE',
  other: '其他',
};

/** 甄選方式（公開場地頁、管理表單共用同一套字） */
export const SELECTION_LABEL: Readonly<Record<SelectionMethod, string>> = {
  first_come: '先到先得',
  lottery: '抽籤',
  tender: '標租',
  invitation: '邀請制',
  review: '書面審查',
};

/** 判斷實際狀態需要的欄位（deadlineAt／applyUntil 可省略，視為沒有） */
export type RecruitmentTiming = Pick<Recruitment, 'status'> &
  Partial<Pick<Recruitment, 'deadlineAt' | 'applyUntil'>>;

/** 是否「目前可報名」：open 或 always_open（find_venues 的 p_recruiting_only 規則，套在實際狀態上） */
export function isRecruiting(status: RecruitmentStatus | null | undefined): boolean {
  return status === 'open' || status === 'always_open';
}

/**
 * 招商最下面那顆按鈕的字（打開 apply_url）：現在能報名才寫「前往報名頁面」。
 * 尚未公告、已額滿、已截止時，同一個網址是公告或說明頁，照樣寫「前往報名頁面」會讓人點進去找不到地方報名。
 */
export function applyPageLabel(status: RecruitmentStatus): '前往報名頁面' | '看招商說明' {
  return isRecruiting(status) ? '前往報名頁面' : '看招商說明';
}

/** 截止時刻是否已到（含當下那一刻，與 SQL `deadline_at <= now()` 相同） */
export function isDeadlineReached(deadlineAt: string | null | undefined, now: Date): boolean {
  if (!deadlineAt) return false;
  // 只有日期：當天（台灣）整天都還能報名，隔天 00:00 起算截止
  if (isDateOnly(deadlineAt)) return taipeiToday(now) > deadlineAt;
  const t = Date.parse(deadlineAt);
  return !Number.isNaN(t) && t <= now.getTime();
}

/**
 * 報名期間（daterange，上界不含）是否已結束：上界 <= 台灣今天。
 * 例：[2026-11-15,2026-12-31) 最後一天是 12/30，台灣 12/31 00:00 起視為結束。
 * 上界為 null（無上界）或格式不對 → 不算結束。
 */
export function isApplyWindowEnded(applyUntil: string | null | undefined, now: Date): boolean {
  if (!isDateOnly(applyUntil)) return false;
  return applyUntil <= taipeiToday(now);
}

/** 單筆招商的實際狀態（與 DB recruitment_effective_status 相同） */
export function effectiveRecruitmentStatus(r: RecruitmentTiming, now: Date): RecruitmentStatus {
  if (r.status !== 'open') return r.status;
  if (isDeadlineReached(r.deadlineAt, now) || isApplyWindowEnded(r.applyUntil, now)) return 'closed';
  return 'open';
}

/**
 * 資料庫寫的是「招商中」，但依截止時刻／報名期間已視為截止。
 * 畫面在「已截止」徽章下加一句說明（主辦單位可能延長，請以公告為準）。
 */
export function isAutoClosed(r: RecruitmentTiming, now: Date): boolean {
  return r.status === 'open' && effectiveRecruitmentStatus(r, now) === 'closed';
}

/** 場地有多筆招商時，卡片顯示哪一個狀態（與 v_venue_cards 相同的優先順序） */
export const STATUS_PRIORITY: Readonly<Record<RecruitmentStatus, number>> = {
  open: 1,
  always_open: 2,
  not_announced: 3,
  full: 4,
  closed: 5,
};

/** 場地層級的招商狀態：先算每筆的實際狀態，再取優先者（v_venue_cards.recruitment_status） */
export function venueRecruitmentStatus(
  recruitments: readonly RecruitmentTiming[],
  now: Date,
): RecruitmentStatus | null {
  let best: RecruitmentStatus | null = null;
  for (const r of recruitments) {
    const s = effectiveRecruitmentStatus(r, now);
    if (best == null || STATUS_PRIORITY[s] < STATUS_PRIORITY[best]) best = s;
  }
  return best;
}

/** 日期字串取早的（'YYYY-MM-DD' 比大小就是日期先後）；都沒有是 null */
function earliest(days: readonly (string | null)[]): string | null {
  return days.reduce((a, b) => (a == null || (b != null && b < a) ? b : a), null);
}

/** 截止時刻 → 還能報名的最後一天（台灣日期）。那一刻（含）起不能報名，所以剛好 00:00 截止時是前一天 */
function lastDayOfDeadline(deadlineAt: string | null | undefined): string | null {
  if (!deadlineAt) return null;
  if (isDateOnly(deadlineAt)) return deadlineAt;
  const t = Date.parse(deadlineAt);
  return Number.isNaN(t) ? null : (toTaipei(new Date(t - 1))?.date ?? null);
}

/**
 * 一筆招商還能報名的最後一天（台灣日期）；不是招商中、沒有截止是 null。與 DB `public.recruitment_last_day` 相同：
 * 截止時刻與報名期間（上界不含 → 前一天）都有時取早的。
 */
export function recruitmentLastDay(r: RecruitmentTiming, now: Date): string | null {
  if (effectiveRecruitmentStatus(r, now) !== 'open') return null;
  return earliest([lastDayOfDeadline(r.deadlineAt), isDateOnly(r.applyUntil) ? addDays(r.applyUntil, -1) : null]);
}

/**
 * 公開標租要先領招標文件才能投標，領取常常比收件早截止：臺北市市場處 2026 年 12 月的四件，收件到下午 5 點，
 * 文件只領到同一天中午 12 點。截止時刻寫的是收件截止，照那個時間趕去會來不及，所以截止時間下面、分享出去的文字都要提醒。
 * 不是每一件都要另外領（新北的招商簡章就附在公告網頁上），所以寫「可能」。確切的時間寫在聯絡說明裡。
 */
export const TENDER_DOCUMENTS_NOTE = '公開標租要先領招標文件，領取可能更早截止，請先看公告。';

/** 現在還能報名、寫了哪天截止的公開標租才要提醒；其他是 null */
export function tenderDocumentsNote(r: RecruitmentTiming & Pick<Recruitment, 'selection'>, now: Date): string | null {
  return r.selection === 'tender' && recruitmentLastDay(r, now) !== null ? TENDER_DOCUMENTS_NOTE : null;
}

/** 場地層級：好幾筆招商中時取最早截止的，免得錯過（v_venue_cards.recruitment_last_day） */
export function venueRecruitmentLastDay(recruitments: readonly RecruitmentTiming[], now: Date): string | null {
  return earliest(recruitments.map((r) => recruitmentLastDay(r, now)));
}

/** 卡片上的招商：狀態徽章，和寫在徽章旁邊的截止日 */
export interface CardRecruitment {
  /** null＝手機裡存的清單已經過了最後一天，現在是什麼狀態要重新讀才知道：不掛徽章，只寫哪天截止了 */
  status: RecruitmentStatus | null;
  /** 「12/28（一）截止」「明天截止」「今天截止」「12/28（一）已截止」；沒有截止日、不是招商中是 null */
  deadline: string | null;
  /** 給 VoiceOver 念的截止日：「2026 年 12 月 28 日截止」 */
  spokenDeadline: string | null;
}

/**
 * 清單卡片與地圖摘要卡的招商。只有日期、沒有時刻：幾點截止點進場地頁看（那裡每一筆都有）。
 *
 * 手機裡存的清單最多用 7 天（離線時看到的就是那一份）。存的時候還在招商、現在過了最後一天 → 拿掉「招商中」，
 * 寫「12/28（一）已截止」，不能讓人以為還來得及。也不改掛「已截止」徽章：同一個場地可能另外有一筆常態招商
 * （2026-12 的水源、興隆、蘭州市場就是），那筆截止後場地的狀態是「常態招商」，重新讀到資料就會換過來。
 * 不知道截止日（這版之前存的、資料庫還沒更新）→ 只有狀態。
 */
export function cardRecruitment(
  v: Pick<VenueCard, 'recruitmentStatus' | 'recruitmentLastDay'>,
  now: Date,
): CardRecruitment | null {
  const status = v.recruitmentStatus;
  if (!status) return null;
  const last = v.recruitmentLastDay;
  if (status !== 'open' || !isDateOnly(last)) return { status, deadline: null, spokenDeadline: null };
  const today = taipeiToday(now);
  const days = diffDays(today, last);
  if (days < 0) {
    return { status: null, deadline: `${formatNearDate(last, today)}已截止`, spokenDeadline: `${formatSpokenDate(last)}已截止` };
  }
  const near = days === 0 ? '今天截止' : days === 1 ? '明天截止' : null;
  return {
    status,
    deadline: near ?? `${formatNearDate(last, today)}截止`,
    spokenDeadline: near ?? `${formatSpokenDate(last)}截止`,
  };
}
