/**
 * 標題列右邊的按鈕（搜尋的「取消」、場地頁的「分享」），放在 Stack.Screen 的 headerRight。
 * 字級上限 1.5 倍：iPhone 標題列的高度由系統固定（44pt），不會跟著字長高，再大會被切掉（DESIGN §3.1）。
 */
import { Pressable, StyleSheet } from 'react-native';

import { FontScaleCap } from '@/constants/fontScale';
import { MIN_TOUCH, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';

import { AppText } from './AppText';
import type { LucideIcon } from './icons';

interface Props {
  label: string;
  icon?: LucideIcon;
  /** 要念得比畫面上的字清楚時才給；開頭要和 label 一樣（語音控制用看到的字找按鈕） */
  accessibilityLabel?: string;
  accessibilityHint: string;
  onPress: () => void;
}

export function HeaderButton({ label, icon: Icon, accessibilityLabel, accessibilityHint, onPress }: Props) {
  const { colors } = useAppTheme();
  return (
    <Pressable
      testID="header-button"
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      onPress={onPress}
      hitSlop={8}
      style={styles.button}>
      {Icon ? <Icon size={20} color={colors.tint} /> : null}
      <AppText variant="body" color="tint" maxFontSizeMultiplier={FontScaleCap.headerButton}>
        {label}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: MIN_TOUCH,
    minWidth: MIN_TOUCH,
    // 網頁版的標題列右邊沒有留白，不加的話字會貼著螢幕邊
    paddingHorizontal: Spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.xs,
  },
});
