/**
 * 分頁標籤（DESIGN §3.1「字級上限的例外」、§5.1）：跟著系統字級放大，最多 FontScaleCap.tabLabel（1.5）倍。
 *
 * 為什麼自己畫、不用 React Navigation 的標籤：它只能「完全放大」或「完全不放大」（tabBarAllowFontScaling），
 * 不能設上限。完全放大時，輔助字級（最大約 3.6 倍）會把 12pt 的標籤放到 43pt，塞不進分頁列、被截成「找…」；
 * 完全不放大又違反「不關 allowFontScaling」。設上限後分頁列依倍率加高（src/lib/tabBarLayout.ts）；
 * 開輔助字級時長按分頁，iOS 會在畫面中間顯示放大的標題（大型內容檢視器，React Navigation 已幫分頁按鈕打開）。
 * VoiceOver 念的是分頁按鈕的名稱，不受這裡的字級影響。
 */
import { StyleSheet, type ColorValue } from 'react-native';

import { FontScaleCap } from '@/constants/fontScale';
import { TAB_LABEL_FONT_SIZE, TAB_LABEL_LINE_HEIGHT } from '@/lib/tabBarLayout';

import { AppText } from './AppText';

interface Props {
  /** React Navigation 給的顏色（選取中／未選取）；放在 style 最後，蓋過 AppText 的預設文字色 */
  color: ColorValue;
  /** 分頁標題 */
  children: string;
  /** 寬螢幕（平板、電腦開網頁版）的分頁標籤在圖示右邊 */
  position: 'beside-icon' | 'below-icon';
}

export function TabLabel({ color, children, position }: Props) {
  return (
    <AppText
      variant="captionStrong"
      numberOfLines={1}
      maxFontSizeMultiplier={FontScaleCap.tabLabel}
      style={[styles.label, position === 'beside-icon' ? styles.beside : null, { color }]}>
      {children}
    </AppText>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: TAB_LABEL_FONT_SIZE, lineHeight: TAB_LABEL_LINE_HEIGHT, textAlign: 'center' },
  beside: { marginStart: 5 },
});
