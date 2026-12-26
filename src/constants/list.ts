/**
 * 場地清單（FlashList）共用的設定。
 *
 * FlashList 2 預設會「維持目前看到的那一張」（maintainVisibleContentPosition）：資料換了，就自動捲到剛才最上面那一張的
 * 新位置。那是給聊天室用的；我們換條件、換分類時，那一張常常排在新清單的中間，最前面的反而看不到。
 * 2026-12-26 用正式資料副本量：找攤位關掉「只看招商中」往下跳 830 像素；鄉鎮市區頁按「夜市」再取消往下跳 2,120 像素，
 * 連分類磚都看不到。關掉以後，資料換了就停在原來的捲動位置（FlashList 文件 Known Issues 3 的做法）。
 * 換了條件要從最上面看起的清單，另外用 src/hooks/useScrollTopOnChange.ts。
 */
export const KEEP_SCROLL_OFFSET = { disabled: true } as const;
