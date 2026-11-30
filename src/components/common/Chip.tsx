/**
 * 可點選的 pill（觸控高度 ≥ 44pt）。
 */
import type { LucideIcon } from '@/components/common/icons';
import { Pressable, StyleSheet } from 'react-native';

import { MIN_TOUCH, Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';

import { AppText } from './AppText';
import { revealOnFocus } from './revealOnFocus';

interface ChipProps {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  icon?: LucideIcon;
  /** 選取時的底色（預設主題 secondary） */
  selectedColor?: string;
  accessibilityHint?: string;
  accessibilityLabel?: string;
  /** 顯示在標籤後的件數（呼叫端負責「< 10 不顯示」規則） */
  count?: number | null;
}

export function Chip({
  label,
  selected = false,
  onPress,
  icon: Icon,
  selectedColor,
  accessibilityHint,
  accessibilityLabel,
  count,
}: ChipProps) {
  const { colors } = useAppTheme();
  const bg = selected ? (selectedColor ?? colors.secondary) : colors.card;
  const fg = selected ? (selectedColor ? '#FFFFFF' : colors.onSecondary) : colors.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityHint={accessibilityHint}
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      onFocus={revealOnFocus}
      style={({ pressed }) => [
        styles.chip,
        { backgroundColor: bg, borderColor: selected ? bg : colors.border, opacity: pressed ? 0.75 : 1 },
      ]}>
      {Icon ? <Icon size={16} color={fg} /> : null}
      <AppText variant="captionStrong" color={fg} numberOfLines={1} maxFontSizeMultiplier={1.5} tabular>
        {label}
        {count != null ? ` ${count}` : ''}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    minHeight: MIN_TOUCH,
    paddingHorizontal: Spacing.lg,
    borderRadius: Radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
  },
});
