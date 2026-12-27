/**
 * 首頁搜尋列下面的兩顆捷徑（APP_SPEC §4.1；元件 src/features/map/HomeShortcuts.tsx）。純函式，jest：__tests__/homeShortcuts.test.ts。
 *
 * 右邊那顆寫「招商中 20+ 處／最快明天截止」。為什麼要有：招商是最有時效的資料，以前要進「找攤位」再打開
 * 「只看招商中」才知道哪裡在招、哪天截止，錯過就要再等幾個月。
 * 資料就是那份清單的第一頁（find_venues，快截止的在前），不另外問資料庫幾處：和按進去看到的一定對得上。
 */
import { diffDays, formatMonthDay, isDateOnly, taipeiToday } from '@/lib/datetime';
import { cardRecruitment, isRecruiting } from '@/lib/recruitment';
import type { VenueCard } from '@/types/domain';

/** 幾天以內的截止日才寫：招到明年七月的寫在首頁，看起來像要趕 */
export const DEADLINE_SOON_DAYS = 30;

export interface RecruitingShortcut {
  /** 第一行 */
  label: string;
  /** 第二行。一定有字：資料回來時按鈕才不會變高、把地圖往下推（§3.4） */
  detail: string;
}

/**
 * @param venues 「只看招商中」清單目前讀到的場地；undefined＝還不知道（第一次打開、離線又沒有快取）
 * @param hasMore 清單後面還有沒有：有就寫「20+ 處」，不能說剛好 20 處
 * @returns null＝知道現在沒有任何場地在招商：不放這顆，按進去是空的
 */
export function recruitingShortcut(
  venues: readonly Pick<VenueCard, 'recruitmentStatus' | 'recruitmentLastDay'>[] | undefined,
  hasMore: boolean,
  now: Date,
): RecruitingShortcut | null {
  // 手機裡存的清單最多用 7 天：存的時候還在招商、現在過了最後一天的不算（和卡片同一套規則）
  const recruiting = (venues ?? []).filter((v) => isRecruiting(cardRecruitment(v, now)?.status));
  if (recruiting.length === 0) {
    // 還沒讀到、或讀到的都過期了但後面還有：不知道有幾處，照樣可以按進去看
    return venues === undefined || hasMore ? { label: '只看招商中', detail: '現在可以報名' } : null;
  }
  return {
    label: `招商中 ${recruiting.length}${hasMore ? '+' : ''} 處`,
    detail: soonestDeadline(recruiting, taipeiToday(now)) ?? '現在可以報名',
  };
}

/** 「最快今天截止」「最快明天截止」「最快 12/28 截止」；30 天內沒有要截止的是 null */
function soonestDeadline(recruiting: readonly Pick<VenueCard, 'recruitmentLastDay'>[], today: string): string | null {
  const days = recruiting.flatMap((v) => (isDateOnly(v.recruitmentLastDay) ? [v.recruitmentLastDay] : [])).sort();
  const first = days[0];
  if (first === undefined) return null;
  const left = diffDays(today, first);
  if (left > DEADLINE_SOON_DAYS) return null;
  return left === 0 ? '最快今天截止' : left === 1 ? '最快明天截止' : `最快 ${formatMonthDay(first)} 截止`;
}

/** 左邊那顆的字，和並排放不下一行時斷在哪裡（讓它自己換行會剩一個「方」字在第二行） */
export const FIND_SHORTCUT_LABEL = '找這週可以擺的地方';
export const FIND_SHORTCUT_TWO_LINES = '找這週可以\n擺的地方';

/** 兩顆的間距、左右留白（單邊）、框線（單邊）、左邊那顆的圖示與它和字的間距（pt） */
export const SHORTCUT_GAP = 8;
export const SHORTCUT_PADDING = 12;
const BORDER = 1;
const ICON = 20;
const ICON_GAP = 8;
/** 字級 1 倍時的字寬（pt）：「招商中 20+ 處」約 103；左邊一個字 16，一行 9 個字、斷成兩行時一行 5 個字 */
const RECRUITING_TEXT = 106;
const FIND_CHAR = 16;
const FIND_CHARS = 9;
const FIND_CHARS_TWO_LINES = 5;
/** 每一行多留一點：iPhone 和瀏覽器的字寬差不到 1 點 */
const SLACK = 2;

export interface HomeShortcutLayout {
  /** 兩顆並排；false＝上下各一列（字放大、螢幕又窄時） */
  beside: boolean;
  /** 右邊那顆最少多寬（並排時）：字還沒回來也先佔住，左邊那顆才不會跟著變寬變窄 */
  recruitingWidth: number;
  /** 左邊的字要斷成兩行 */
  twoLines: boolean;
}

/** 字會跟著字級放大，留白、框線、圖示不會 */
export function homeShortcutLayout(rowWidth: number, fontScale: number): HomeShortcutLayout {
  const chrome = (SHORTCUT_PADDING + BORDER) * 2;
  const recruitingWidth = Math.ceil(RECRUITING_TEXT * fontScale) + chrome;
  const room = rowWidth - SHORTCUT_GAP - recruitingWidth - chrome - ICON - ICON_GAP - SLACK;
  const char = FIND_CHAR * fontScale;
  const beside = room >= FIND_CHARS_TWO_LINES * char;
  return { beside, recruitingWidth, twoLines: beside && room < FIND_CHARS * char };
}
