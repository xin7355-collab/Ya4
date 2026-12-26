/**
 * 文字元件：套用字級（中文行高 ≥ 1.4）與主題色。
 *
 * - 支援動態字級：不關 allowFontScaling，也不預設 maxFontSizeMultiplier
 *   （DESIGN §3.1：只有「字級上限的例外」表上的位置可設，值用 src/constants/fontScale.ts 的 FontScaleCap，由呼叫端自行傳入）
 * - 不預設 numberOfLines：字放大時換行，不截成「…」（例外同樣列在 DESIGN §3.1）
 * - `tabular`：金額、日期、距離、件數用等寬數字（fontVariant: tabular-nums）。內容真的有數字時放大上限 FontScaleCap.number：
 *   字放到最大時一個日期、一個金額還放得進一行，不會從數字中間換行（呼叫端自己傳的上限優先）
 */
import { Text, type TextProps } from 'react-native';

import {
  FontFamily,
  TABULAR_NUMS,
  Typography,
  type ThemeColors,
  type TypographyVariant,
} from '@/constants/theme';
import { FontScaleCap } from '@/constants/fontScale';
import { useAppTheme } from '@/hooks/useAppTheme';
import { hasDigits } from '@/lib/numberText';

const NUMBER_CAP = { maxFontSizeMultiplier: FontScaleCap.number };

export interface AppTextProps extends TextProps {
  variant?: TypographyVariant;
  /** 主題色名稱，或直接給色碼 */
  color?: keyof ThemeColors | (string & {});
  /** 等寬數字（金額、日期、距離、件數） */
  tabular?: boolean;
}

export function AppText({ variant = 'body', color = 'text', tabular, style, ...rest }: AppTextProps) {
  const { colors } = useAppTheme();
  const resolved = color in colors ? colors[color as keyof ThemeColors] : color;
  return (
    <Text
      {...(tabular && hasDigits(rest.children) ? NUMBER_CAP : null)}
      {...rest}
      style={[Typography[variant], { color: resolved, fontFamily: FontFamily }, tabular ? TABULAR_NUMS : null, style]}
    />
  );
}
