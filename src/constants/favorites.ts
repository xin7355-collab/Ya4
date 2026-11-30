/**
 * 收藏的固定值與畫面文字（APP_SPEC §4.7）。
 *
 * 放在 constants（不放在 store）是為了讓畫面邏輯與測試可以引用文字，
 * 又不會連帶載入 store（store 一載入就會開始讀本機資料庫）。`@/store/favorites` 仍會轉出這兩個常數。
 */

/** 收藏上限（APP_SPEC §4.7 建議值；ADR-0009） */
export const FAVORITES_LIMIT = 200;

export const FAVORITES_MESSAGES = {
  load_failed: '收藏暫時無法讀取，請稍後再試。',
  /** APP_SPEC §4.7 錯誤狀態的固定文字 */
  save_failed: '收藏沒有存成功，請再試一次',
  limit_reached: `收藏已達 ${FAVORITES_LIMIT} 筆上限，請先移除不需要的收藏。`,
  not_ready: '收藏還在讀取中，請稍候再試。',
} as const;

export type FavoritesNoticeKind = keyof typeof FAVORITES_MESSAGES;
