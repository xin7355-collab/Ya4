/**
 * 篩選 chip（DESIGN §5.3）：視覺高 36pt，hitSlop 補到 44pt，pill。
 * 未選：surface.muted＋text.primary（有選單時加 ChevronDown）；
 * 已選：action.secondary 底＋Check 圖示＋**顯示所選值**（不只靠顏色）。
 */
import { Check, ChevronDown, type LucideIcon } from '@/components/common/icons';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { revealOnFocus } from '@/components/common/revealOnFocus';
import { FontScaleCap } from '@/constants/fontScale';
import { MIN_TOUCH, Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';

const CHIP_HEIGHT = 36;
const HIT = (MIN_TOUCH - CHIP_HEIGHT) / 2;
const ICON = 16;

export interface FilterChipProps {
  /** 條件名稱（未選時顯示），例「星期」 */
  label: string;
  /** 已選的值（顯示在 chip 上），例「週六」；有值即為已選 */
  value?: string | null;
  /** 開關型 chip（只看招商中、只看合法性已查證）用；不用傳 value，打開時念「○○，開啟，已選取」 */
  selected?: boolean;
  /** 點開是底部選單 */
  hasMenu?: boolean;
  /** 換了條件、新的結果還沒回來：箭頭換成轉圈。佔的位置和箭頭一樣大，旁邊的東西不會跟著移動 */
  busy?: boolean;
  icon?: LucideIcon;
  onPress: () => void;
}

export function FilterChip({ label, value, selected, hasMenu, busy = false, icon: Icon, onPress }: FilterChipProps) {
  const { colors } = useAppTheme();
  const on = selected ?? Boolean(value);
  const bg = on ? colors.secondary : colors.surfaceMuted;
  const fg = on ? colors.onSecondary : colors.text;
  const text = on && value ? value : label;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on, busy }}
      accessibilityLabel={`${label}，${on ? `${value ?? '開啟'}，已選取` : '不限'}`}
      accessibilityHint={hasMenu ? '開啟選項' : undefined}
      hitSlop={{ top: HIT, bottom: HIT, left: 2, right: 2 }}
      onPress={onPress}
      onFocus={revealOnFocus}
      style={({ pressed }) => [
        styles.chip,
        { backgroundColor: bg, borderColor: on ? bg : colors.border, opacity: pressed ? 0.75 : 1 },
      ]}>
      {on ? <Check size={ICON} color={fg} /> : Icon ? <Icon size={ICON} color={fg} /> : null}
      <AppText variant="captionStrong" color={fg} numberOfLines={1} maxFontSizeMultiplier={FontScaleCap.chip} tabular>
        {text}
      </AppText>
      {busy ? (
        <View style={styles.busy}>
          <ActivityIndicator size="small" color={fg} style={styles.busyIcon} />
        </View>
      ) : hasMenu ? (
        <ChevronDown size={ICON} color={fg} />
      ) : null}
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
  // iOS 的小轉圈固定 20pt，縮成和箭頭一樣大
  busy: { width: ICON, height: ICON, alignItems: 'center', justifyContent: 'center' },
  busyIcon: { transform: [{ scale: ICON / 20 }] },
});
