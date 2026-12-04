/**
 * 場地頁底部行動列（VenueActionBar）每一格按鈕的共用樣式：收藏按鈕（FavoriteButton）也是其中一格，兩邊要一模一樣。
 */
import { StyleSheet } from 'react-native';

import { MIN_TOUCH, Radius, Spacing } from '@/constants/theme';

/**
 * 行動列的字最多放大到 1.5 倍（DESIGN §3.1：分頁標籤、chip、行動列可以設上限 ≥ 1.5）。
 * 為什麼可以設上限：四格並排在 320pt 寬的 iPhone SE 上每格約 73pt，最大字級會把「已收藏」擠成直排；
 * 行動列只是捷徑，同樣的按鈕在頁面內容裡都有，那些跟著系統字級放大，螢幕閱讀器念的是完整名稱。
 */
export const ACTION_BAR_LABEL_MAX_SCALE = 1.5;

export const actionBarStyles = StyleSheet.create({
  button: {
    flex: 1,
    // 56pt：比 44pt 觸控下限高，圖示加一行字放得下，也比較好在走路時按到
    minHeight: MIN_TOUCH + Spacing.md,
    minWidth: MIN_TOUCH,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.xxs,
    paddingVertical: Spacing.xs,
    paddingHorizontal: Spacing.xxs,
  },
});
