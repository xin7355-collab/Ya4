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
import type { FavoritesNotice, FavoritesStatus } from '@/store/favorites';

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
