/**
 * 篩選 chip（DESIGN §5.3）：視覺高 36pt，hitSlop 補到 44pt，pill。
 * 未選：surface.muted＋text.primary（有選單時加 ChevronDown）；
 * 已選：action.secondary 底＋Check 圖示＋**顯示所選值**（不只靠顏色）。
 */
import { Check, ChevronDown, type LucideIcon } from '@/components/common/icons';
import { Pressable, StyleSheet } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { revealOnFocus } from '@/components/common/revealOnFocus';
import { FontScaleCap } from '@/constants/fontScale';
import { MIN_TOUCH, Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';

const CHIP_HEIGHT = 36;
const HIT = (MIN_TOUCH - CHIP_HEIGHT) / 2;

export interface FilterChipProps {
  /** 條件名稱（未選時顯示），例「星期」 */
  label: string;
  /** 已選的值（顯示在 chip 上），例「週六」；有值即為已選 */
  value?: string | null;
  /** 開關型 chip（只看招商中、只看合法性已查證）用；不用傳 value，打開時念「○○，開啟，已選取」 */
  selected?: boolean;
  /** 點開是底部選單 */
  hasMenu?: boolean;
  icon?: LucideIcon;
  onPress: () => void;
}

export function FilterChip({ label, value, selected, hasMenu, icon: Icon, onPress }: FilterChipProps) {
  const { colors } = useAppTheme();
  const on = selected ?? Boolean(value);
  const bg = on ? colors.secondary : colors.surfaceMuted;
  const fg = on ? colors.onSecondary : colors.text;
  const text = on && value ? value : label;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      accessibilityLabel={`${label}，${on ? `${value ?? '開啟'}，已選取` : '不限'}`}
      accessibilityHint={hasMenu ? '開啟選項' : undefined}
      hitSlop={{ top: HIT, bottom: HIT, left: 2, right: 2 }}
      onPress={onPress}
      onFocus={revealOnFocus}
      style={({ pressed }) => [
        styles.chip,
        { backgroundColor: bg, borderColor: on ? bg : colors.border, opacity: pressed ? 0.75 : 1 },
      ]}>
      {on ? <Check size={16} color={fg} /> : Icon ? <Icon size={16} color={fg} /> : null}
      <AppText variant="captionStrong" color={fg} numberOfLines={1} maxFontSizeMultiplier={FontScaleCap.chip} tabular>
        {text}
      </AppText>
      {hasMenu ? <ChevronDown size={16} color={fg} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    height: CHIP_HEIGHT,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
  },
});
