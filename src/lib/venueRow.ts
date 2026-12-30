/**
 * 收藏、搜尋結果、「我要賣什麼」的一列寫什麼（APP_SPEC §4.6、§4.7、§4.11）：能不能去擺、有沒有在招商、哪天截止、現況。
 * 純函式，jest：__tests__/venueRow.test.ts
 *
 * 三個地方用同一個函式：同一個場地不會在收藏寫「招商中」、在搜尋結果又看不出來。
 * 找攤位、鄉鎮市區頁的卡片另外寫（VenueCardItem），那裡還有時段、攤位費與可信度。
 */
import { RECRUITMENT_STATUS } from '@/constants/kinds';
import type { VenueStatusInfo } from '@/types/domain';

import { cardNote } from './cardNote';
import { cardRecruitment, type CardRecruitment } from './recruitment';
import { favoriteAvailabilityLabel, favoriteBadgeStatus, isFavoriteDimmed, type FavoriteAvailability } from './venueStatus';

/** 名稱與地區下面多寫的一行（「我要賣什麼」：幾攤有賣、清冊怎麼寫、清單多舊） */
export interface VenueRowLine {
  text: string;
  /** 給 VoiceOver 念的；沒有就念 text（日期寫成 2018/04/09 會念成一串數字與斜線） */
  spoken?: string;
  /** main＝這一列要回答的那一句；alert＝要注意；沒寫＝補充 */
  tone?: 'main' | 'alert';
}

export interface VenueRowSource {
  name: string;
  /** 哪一區；搜尋結果後面可能接「・又稱「…」」 */
  area: string;
  isDemo: boolean;
  /** 現在能不能去；unknown＝不知道（沒查到、App 不認得的狀態） */
  availability: FavoriteAvailability;
  /** 招商與場地說明；沒查到是 undefined */
  now: Partial<VenueStatusInfo> | undefined;
  lines?: readonly VenueRowLine[];
}

export interface VenueRowView extends Pick<VenueRowSource, 'name' | 'area' | 'isDemo'> {
  /** 暫停營業、已歇業、已下架的徽章；營業中、不知道是 null */
  badge: ReturnType<typeof favoriteBadgeStatus>;
  dimmed: boolean;
  recruitment: CardRecruitment | null;
  /** 場地說明的開頭（正在改建、這裡是中繼市場、只有誰能申請） */
  note: string | null;
  lines: readonly VenueRowLine[];
  accessibilityLabel: string;
}

/**
 * - 招商只寫營業中的：「暫停營業」旁邊又寫「招商中」，會讓人以為現在就能報名（場地頁有招商，上面附提醒）
 * - 已歇業、已下架的不寫說明：已經不能去擺
 * - 不知道現在能不能去的只有名稱與地區
 */
export function venueRowView({ name, area, isDemo, availability, now, lines = [] }: VenueRowSource, today: Date): VenueRowView {
  const recruitment =
    availability === 'open'
      ? cardRecruitment({ recruitmentStatus: now?.recruitmentStatus ?? null, recruitmentLastDay: now?.recruitmentLastDay }, today)
      : null;
  const note = availability === 'open' || availability === 'temporarily_closed' ? cardNote(now?.description) : null;
  return {
    name,
    area,
    isDemo,
    badge: favoriteBadgeStatus(availability),
    dimmed: isFavoriteDimmed(availability),
    recruitment,
    note,
    lines,
    // 整列是一個按鈕，VoiceOver 只念這一句：狀態念在名稱後面，先知道「已歇業」再決定要不要打開
    accessibilityLabel: [
      name,
      favoriteAvailabilityLabel(availability),
      isDemo ? '示意資料' : null,
      area,
      ...lines.map((l) => l.spoken ?? l.text),
      recruitment?.status ? RECRUITMENT_STATUS[recruitment.status].label : null,
      recruitment?.spokenDeadline,
      note,
    ]
      .filter(Boolean)
      .join('，'),
  };
}
