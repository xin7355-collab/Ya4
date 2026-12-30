/**
 * 收藏畫面的顯示規則（純函式，jest 測試：__tests__/presentation.test.ts）。
 *
 * 對應 APP_SPEC §4.7 與對抗式審查 ADV-01／ADV-01c／ADV-05：
 * - 開機讀取完成前（loading）或讀取失敗（error）時，收藏按鈕停用；store 本身也會拒絕寫入，畫面只是讓兩邊一致。
 * - 讀取失敗時，收藏分頁顯示「讀取失敗＋重試」，**絕不**顯示「還沒有收藏」（使用者會以為收藏不見了）。
 * - 「這一次操作」的結果（沒存成功、已達上限）用短暫訊息告訴使用者；讀取中／讀取失敗已有固定的畫面狀態，不再重複跳訊息。
 *
 * 只 import 型別與常數，不載入 store（store 一載入就會開始讀本機資料庫）。
 */
import { FAVORITES_MESSAGES, type FavoritesNoticeKind } from '@/constants/favorites';
import { RECRUITMENT_STATUS } from '@/constants/kinds';
import { Motion } from '@/constants/theme';
import { cardNote } from '@/lib/cardNote';
import { cardRecruitment, type CardRecruitment } from '@/lib/recruitment';
import {
  favoriteAvailability,
  favoriteAvailabilityLabel,
  favoriteBadgeStatus,
  isFavoriteDimmed,
} from '@/lib/venueStatus';
import type { FavoritesNotice, FavoritesStatus, FavoriteVenue } from '@/store/favorites';
import type { VenueStatusLookup } from '@/types/domain';

/** 短暫訊息在畫面上保留的時間（毫秒）。訊息同時會以 alert／live region 念給螢幕閱讀器 */
export const FAVORITES_FLASH_MS = 6000;

export interface FavoriteButtonView {
  /** 讀取中或讀取失敗 → 停用 */
  disabled: boolean;
  /** 讀取中（螢幕閱讀器會念「忙碌」） */
  busy: boolean;
  /** 無障礙名稱：按下去會做什麼 */
  accessibilityLabel: '加入收藏' | '取消收藏';
  /** 按鈕上的字 */
  text: '收藏' | '已收藏';
  /** 按鈕下方的固定說明（讀取失敗時才有），旁邊附「重試」 */
  statusMessage: string | null;
}

export function favoriteButtonView(status: FavoritesStatus, isFavorite: boolean): FavoriteButtonView {
  return {
    disabled: status !== 'ready',
    busy: status === 'loading',
    accessibilityLabel: isFavorite ? '取消收藏' : '加入收藏',
    text: isFavorite ? '已收藏' : '收藏',
    statusMessage: favoritesLoadMessage(status),
  };
}

/** 收藏彈跳（DESIGN §7 第 4 項）：圖示 scale 1→1.25（120ms），再 spring 回 1（damping 12、stiffness 220，總長約 300ms） */
export const FAVORITE_BOUNCE = { peakScale: 1.25, upMs: Motion.fast, damping: 12, stiffness: 220 } as const;

export interface FavoritePressFeedback {
  /** 圖示要不要彈跳 */
  bounce: boolean;
  /** 觸覺回饋：加入收藏用 success（DESIGN §7）、取消收藏用輕觸 */
  haptic: 'success' | 'light';
}

/**
 * 按了收藏鈕之後的回饋（DESIGN §7 第 4 項）：
 * - 只有「加入收藏」彈跳：彈跳是「收好了」的確認；取消時也跳一下，看起來反而像又收了一次（以前兩個都跳）。
 * - 開啟「減少動態效果」時不彈跳，只換實心圖示＋觸覺；觸覺不是唯一的回饋（按鈕的字也從「收藏」變「已收藏」）。
 * - 沒有加進去（已達上限）時 nowFavorite 是 false：不彈跳，不讓人以為收好了。
 */
export function favoritePressFeedback(nowFavorite: boolean, reduceMotion: boolean): FavoritePressFeedback {
  return { bounce: nowFavorite && !reduceMotion, haptic: nowFavorite ? 'success' : 'light' };
}

/**
 * 收藏讀取失敗的固定說明（旁邊附「重試」）；其他狀態回 null。
 * 場地頁的收藏按鈕在底部行動列裡、放不下說明，由行動列顯示在按鈕列上方（FavoriteNotices），和按鈕用同一句話。
 */
export function favoritesLoadMessage(status: FavoritesStatus): string | null {
  return status === 'error' ? FAVORITES_MESSAGES.load_failed : null;
}

export type FavoritesScreenView = 'loading' | 'error' | 'empty' | 'list';

/** 收藏分頁要顯示什麼：讀取失敗優先於「沒有收藏」 */
export function favoritesScreenView(status: FavoritesStatus, count: number): FavoritesScreenView {
  if (status === 'error') return 'error';
  if (status === 'loading') return 'loading';
  return count > 0 ? 'list' : 'empty';
}

export interface FavoriteRowView {
  area: string;
  /** 暫停營業、已歇業、已下架的徽章；營業中、沒查到是 null */
  badge: ReturnType<typeof favoriteBadgeStatus>;
  dimmed: boolean;
  recruitment: CardRecruitment | null;
  /** 場地說明的開頭（正在改建、這裡是中繼市場、只有誰能申請） */
  note: string | null;
  accessibilityLabel: string;
}

/**
 * 收藏清單的一列：能不能去擺、有沒有在招商、哪天截止，不用一個一個點進場地頁看。
 * - 招商只寫營業中的：「暫停營業」旁邊又寫「招商中」，會讓人以為現在就能報名（場地頁有招商，上面附提醒）
 * - 已歇業、已下架的不寫說明：已經不能去擺
 * - 沒查到的只有收藏時存的名稱與地區，不寫舊的招商狀態（畫面最上面會說有幾個沒讀到）
 */
export function favoriteRowView(
  f: Pick<FavoriteVenue, 'id' | 'name' | 'countyName' | 'districtName' | 'isDemo'>,
  lookup: VenueStatusLookup | undefined,
  today: Date,
): FavoriteRowView {
  const availability = favoriteAvailability(f.id, lookup);
  const info = lookup?.statuses.get(f.id.toLowerCase());
  const recruitment = info && availability === 'open' ? cardRecruitment(info, today) : null;
  const note = info && (availability === 'open' || availability === 'temporarily_closed') ? cardNote(info.description) : null;
  const area = `${f.countyName}${f.districtName}`;
  return {
    area,
    badge: favoriteBadgeStatus(availability),
    dimmed: isFavoriteDimmed(availability),
    recruitment,
    note,
    // 整列是一個按鈕，VoiceOver 只念這一句：狀態念在名稱後面，先知道「已歇業」再決定要不要打開
    accessibilityLabel: [
      f.name,
      favoriteAvailabilityLabel(availability),
      f.isDemo ? '示意資料' : null,
      area,
      recruitment?.status ? RECRUITMENT_STATUS[recruitment.status].label : null,
      recruitment?.spokenDeadline,
      note,
    ]
      .filter(Boolean)
      .join('，'),
  };
}

/** 需要短暫顯示的訊息種類（「這一次操作」的結果） */
const FLASH_KINDS: ReadonlySet<FavoritesNoticeKind> = new Set(['save_failed', 'limit_reached']);

export interface FavoritesFlash {
  kind: FavoritesNoticeKind;
  message: string;
}

/** store 的 notice 要不要短暫顯示；load_failed／not_ready 由按鈕與分頁的固定狀態表示，回傳 null */
export function flashFor(notice: FavoritesNotice | null): FavoritesFlash | null {
  if (!notice || !FLASH_KINDS.has(notice.kind)) return null;
  return { kind: notice.kind, message: notice.message };
}
