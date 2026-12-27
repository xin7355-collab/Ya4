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

/**
 * 收藏分頁頂部的說明（APP_SPEC §4.7）：收藏不會上傳，刪除 App 就沒了——先講清楚，免得換手機或重裝後以為被弄丟。
 * 以前寫「登入功能推出後可同步」：P1 沒有帳號，不先承諾還沒有的功能。
 */
export const FAVORITES_STORAGE_NOTE = '收藏只存在這支手機，刪除 App 會一起刪除。';

/**
 * 網頁版（ADR-0022）的說明：存在瀏覽器裡，不是刪除 App 才會不見。Safari 使用超過 7 天都沒有碰這個網站，
 * 就會清掉網站存的東西（WebKit 2020 年公告的規則），所以要先講，不要讓人以為收藏是我們弄丟的。
 */
export const FAVORITES_STORAGE_NOTE_WEB =
  '收藏只存在這個瀏覽器：清除瀏覽資料，或太久沒有打開這個網站，收藏可能會不見。';

/** 收藏分頁空狀態的說明（APP_SPEC §4.7、DESIGN §5.9），下面的按鈕是「去找攤位」 */
export const FAVORITES_EMPTY_MESSAGE = '在場地頁按收藏，資料只存在這支手機。';
