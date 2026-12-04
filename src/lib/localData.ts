/**
 * 「我的 → 本機資料」的清除快取、清除收藏（APP_SPEC §4.9：兩個各自確認；清除快取不會清掉收藏）：
 * 每一列的說明、能不能按、確認區的文字、做完後的結果。畫面與 hook 只接資料，文字與判斷都在這裡（有 jest 測試）。
 *
 * 用詞：列的標題用規格的「清除快取／清除收藏」，按鈕與結果也一律說「清除」，不混用「刪除」「移除」，
 * 免得攤販以為是不同的動作。「快取」是技術詞，所以說明文字直接講會刪掉什麼、不會刪掉什麼。
 */
import type { FavoritesNoticeKind } from '@/constants/favorites';

/** 一個清除動作的結果（成功或失敗都給一句話，畫面直接顯示） */
export interface ActionResult {
  ok: boolean;
  message: string;
}

/** 一列清除動作在畫面上的樣子 */
export interface ClearActionView {
  /** 現在不能按（例：收藏還在讀取、沒有收藏） */
  disabled: boolean;
  /** 列的說明：會清掉什麼、不會清掉什麼；不能按的時候說原因 */
  subtitle: string;
  /** 確認區的問題 */
  confirmTitle: string;
  /** 確認區的補充說明 */
  confirmDetail: string;
  /** 確認按鈕 */
  confirmLabel: string;
}

/** 收藏 store 的狀態（與 src/store/favorites.ts 的 FavoritesStatus 相同；這裡不匯入 store，載入 store 就會開始讀資料庫） */
export type LocalFavoritesStatus = 'loading' | 'ready' | 'error';

export const CLEAR_CACHE_TITLE = '清除快取';
export const CLEAR_FAVORITES_TITLE = '清除收藏';

/** 清除快取；restoring = 還在從手機讀出上次存的資料（這時候清，讀完會把舊資料放回去，所以先不給按） */
export function clearCacheView(restoring: boolean): ClearActionView {
  return {
    disabled: restoring,
    subtitle: restoring
      ? '正在讀出這支手機存的資料，稍候就能清除。'
      : '刪掉這支手機存的場地資料，重新從網路讀最新的。收藏不會被清除。',
    confirmTitle: '確定要清除快取嗎？',
    confirmDetail: '清除後會重新從網路讀資料；沒有網路的話，要等連上網路才看得到場地資料。收藏不會被清除。',
    confirmLabel: '清除快取',
  };
}

export function clearCacheResult(ok: boolean): ActionResult {
  return ok
    ? { ok, message: '已清除快取，正在重新讀取最新資料。' }
    : { ok, message: '快取沒有清除成功，請再按一次。' };
}

/** 清除收藏；count = 目前的收藏數 */
export function clearFavoritesView(status: LocalFavoritesStatus, count: number): ClearActionView {
  const confirm = {
    confirmTitle: `確定要清除 ${count} 個收藏嗎？`,
    confirmDetail: '只會清除這支手機上的收藏，清除後不能復原；場地資料不受影響。',
    confirmLabel: `清除 ${count} 個收藏`,
  };
  if (status === 'loading') return { ...confirm, disabled: true, subtitle: '收藏還在讀取中，請稍候。' };
  if (status === 'error') {
    return { ...confirm, disabled: true, subtitle: '收藏暫時無法讀取，現在不能清除；請到「收藏」分頁按「重試」。' };
  }
  if (count <= 0) return { ...confirm, disabled: true, subtitle: '這支手機上還沒有收藏。' };
  return { ...confirm, disabled: false, subtitle: `清除這支手機上的 ${count} 個收藏，清除後不能復原。` };
}

/**
 * 清除收藏的結果。失敗時依收藏 store 留下的原因（notice）說明：
 * 讀取中、讀取失敗是「還不能清」，寫入失敗是「收藏都還在、再按一次」。
 */
export function clearFavoritesResult(ok: boolean, count: number, reason?: FavoritesNoticeKind | null): ActionResult {
  if (ok) return { ok, message: `已清除 ${count} 個收藏。` };
  if (reason === 'not_ready') return { ok, message: '收藏還在讀取中，請稍候再按。' };
  if (reason === 'load_failed') return { ok, message: '收藏暫時無法讀取，請到「收藏」分頁按「重試」後再清除。' };
  return { ok, message: '收藏沒有清除成功，收藏都還在，請再按一次。' };
}
