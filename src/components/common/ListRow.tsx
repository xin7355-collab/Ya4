/**
 * 清單列（觸控高度 ≥ 56pt）：標題、副標、右側數字或箭頭。
 */
import {
  ChevronRight,
  type LucideIcon,
} from '@/components/common/icons';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';

import { AppText } from './AppText';

interface ListRowProps {
  title: string;
  subtitle?: string | null;
  right?: ReactNode;
  icon?: LucideIcon;
  iconColor?: string;
  onPress?: () => void;
  dimmed?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  /** 副標最多幾行（預設 2；說明型的靜態列傳 0 = 不截斷） */
  subtitleLines?: number;
  /** 副標下方（例：收藏清單的「已歇業」徽章）；放在文字欄裡，窄螢幕時不跟標題搶寬度 */
  footer?: ReactNode;
}

export function ListRow({
  title,
  subtitle,
  right,
  icon: Icon,
  iconColor,
  onPress,
  dimmed,
  accessibilityLabel,
  accessibilityHint,
  subtitleLines = 2,
  footer,
}: ListRowProps) {
  const { colors } = useAppTheme();
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      onPress={onPress}
      disabled={!onPress}
      style={({ pressed }) => [
        styles.row,
        { borderBottomColor: colors.border, backgroundColor: pressed ? colors.surfaceMuted : 'transparent' },
      ]}>
      {Icon ? <Icon size={22} color={iconColor ?? colors.text} /> : null}
      <View style={styles.texts}>
        <AppText variant="bodyStrong" color={dimmed ? 'textSecondary' : 'text'} numberOfLines={2}>
          {title}
        </AppText>
        {subtitle ? (
          <AppText variant="caption" color="textSecondary" numberOfLines={subtitleLines}>
            {subtitle}
          </AppText>
        ) : null}
        {footer}
      </View>
      {right}
      {onPress ? <ChevronRight size={20} color={colors.textSecondary} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    paddingVertical: Spacing.sm,
    paddingHorizontal: Spacing.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  texts: { flex: 1, gap: 2 },
});
