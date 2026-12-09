/**
 * 可點選的 pill（觸控高度 ≥ 44pt）。
 * - selected：篩選類 chip 的「已選」（VoiceOver 會唸「已選取」）
 * - emphasized：只是外觀醒目、不是選取（例：首頁已有資料的縣市 chip；用 selected 會讓 VoiceOver 唸「已選取」，像是篩選條件）
 * - count／note：標籤後面的件數或狀態字（例：「建置中」），note 用次要文字色
 */
import type { LucideIcon } from '@/components/common/icons';
import { Pressable, StyleSheet } from 'react-native';

import { FontScaleCap } from '@/constants/fontScale';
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
  /** 和選取一樣醒目，但不是選取狀態 */
  emphasized?: boolean;
  /** 顯示在標籤後的狀態字（次要文字色），例：「建置中」 */
  note?: string | null;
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
  emphasized = false,
  note,
}: ChipProps) {
  const { colors } = useAppTheme();
  const filled = selected || emphasized;
  const bg = filled ? (selectedColor ?? colors.secondary) : colors.card;
  const fg = filled ? (selectedColor ? '#FFFFFF' : colors.onSecondary) : colors.text;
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
        { backgroundColor: bg, borderColor: filled ? bg : colors.border, opacity: pressed ? 0.75 : 1 },
      ]}>
      {Icon ? <Icon size={16} color={fg} /> : null}
      <AppText variant="captionStrong" color={fg} numberOfLines={1} maxFontSizeMultiplier={FontScaleCap.chip} tabular>
        {label}
        {count != null ? ` ${count}` : ''}
      </AppText>
      {note ? (
        <AppText variant="caption" color={filled ? fg : 'textSecondary'} numberOfLines={1} maxFontSizeMultiplier={FontScaleCap.chip}>
          {note}
        </AppText>
      ) : null}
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
