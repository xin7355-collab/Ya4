/**
 * 收藏 store 的 notice「取用者」：從 useFavoritesNotice 抽出來，才能不靠元件測試工具直接測（專案沒有 testing-library）。
 *
 * 規則（APP_SPEC §4.7）：
 * - 開始取用時，已經在等的訊息（例如在別的分頁時寫入失敗）立刻取用一次；之後每則新訊息都取用。
 * - 取用＝先 dismissNotice()（同一則訊息不會在下一個畫面又出現一次），要短暫顯示的種類才呼叫 onFlash。
 * - 停止取用後（畫面失去焦點）的新訊息留在 store，等下一個聚焦的畫面取用。
 *
 * 為什麼用 subscribe：notice 是外部 store 發出的事件，在訂閱回呼裡 setState 是 React 建議的寫法；
 * 若把 notice 讀成 props 再在 effect 本體同步 setState，每則訊息都多一輪連鎖重新渲染（react-hooks/set-state-in-effect）。
 */
import type { StoreApi } from 'zustand';

import type { FavoritesNotice, FavoritesState } from '@/store/favorites';

import { flashFor, type FavoritesFlash } from './presentation';

export type NoticeSource = Pick<StoreApi<FavoritesState>, 'getState' | 'subscribe'>;

/** 開始取用 notice；回傳停止函式（給 useEffect 的清除函式用） */
export function consumeFavoritesNotices(source: NoticeSource, onFlash: (flash: FavoritesFlash) => void): () => void {
  const consume = (notice: FavoritesNotice | null) => {
    if (!notice) return;
    const next = flashFor(notice);
    // dismissNotice 會同步再觸發一次 subscribe 回呼；那時 notice 已是 null，上面直接返回，不會遞迴或重複顯示
    source.getState().dismissNotice();
    if (next) onFlash(next);
  };
  const unsubscribe = source.subscribe((state, prev) => {
    if (state.notice !== prev.notice) consume(state.notice);
  });
  consume(source.getState().notice);
  return unsubscribe;
}
