/**
 * 分頁列高度跟著分頁標籤的字級長高（DESIGN §3.1「字級上限的例外」、§5.1）。
 *
 * 分頁標籤跟著系統字級放大、最多 FontScaleCap.tabLabel（1.5）倍。分頁列原本固定 56pt 高：
 * 字放大後標籤會掉出分頁列、壓到底部的主畫面指示條。這裡依標籤「實際放大的倍率」把分頁列加高同樣的量。
 *
 * 56pt 怎麼來的（React Navigation 直式分頁）：上下各 5pt 內距＋圖示框 28pt＋標籤行高 16pt＝54pt，再留 2pt。
 * 網頁版拿不到系統字級（react-native-web 的 fontScale 永遠是 1），分頁列維持 56pt。
 */
import { FontScaleCap } from '@/constants/fontScale';

/** 分頁標籤 1 倍時的字級與行高（TabLabel 用同一組值，分頁列才算得準） */
export const TAB_LABEL_FONT_SIZE = 12;
export const TAB_LABEL_LINE_HEIGHT = 16;
/** 1 倍字級時分頁列的內容高度（不含底部安全區） */
export const TAB_BAR_BASE_HEIGHT = 56;

/**
 * 分頁標籤實際放大的倍率：系統字級倍率夾在 1 到上限之間。
 * 比預設小的字級（倍率 < 1）不把分頁列變矮（圖示一樣大）；拿不到倍率（NaN、0）當 1。
 */
export function tabLabelScale(fontScale: number): number {
  if (!Number.isFinite(fontScale) || fontScale <= 1) return 1;
  return Math.min(fontScale, FontScaleCap.tabLabel);
}

/** 分頁列的內容高度（不含底部安全區）：標籤行高放大多少，分頁列就加高多少；無條件進位到整數 pt，標籤不會被切到 */
export function tabBarContentHeight(fontScale: number): number {
  return Math.ceil(TAB_BAR_BASE_HEIGHT + TAB_LABEL_LINE_HEIGHT * (tabLabelScale(fontScale) - 1));
}
