/**
 * 多選的 chip 群組（營業星期、農曆日）：標籤在上、選項自動換行、下方可放快速選取（每天、初一十五）。
 * 每個 chip 是 checkbox 角色並把勾選狀態寫在 accessibilityState，VoiceOver 會唸「週二，核取方塊，已勾選」，
 * 不只靠顏色表示選取；觸控高度沿用 Chip（≥ 44pt）。
 */
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Check } from '@/components/common/icons';
import { revealOnFocus } from '@/components/common/revealOnFocus';
import { FontScaleCap } from '@/constants/fontScale';
import { MIN_TOUCH, Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';

export interface MultiChoiceOption<T extends number | string> {
  value: T;
  label: string;
  /** 讀螢幕用（例：農曆「初一」唸成「農曆初一」） */
  a11y?: string;
}

export interface QuickPick<T extends number | string> {
  label: string;
  values: readonly T[];
}

interface Props<T extends number | string> {
  label: string;
  options: readonly MultiChoiceOption<T>[];
  value: readonly T[];
  onChange: (value: T[]) => void;
  /** 快速選取：按下去直接換成這組（再按一次同一組就清除） */
  quickPicks?: readonly QuickPick<T>[];
  hint?: string | null;
  error?: string | null;
}

function sameSet<T>(a: readonly T[], b: readonly T[]): boolean {
  if (a.length !== b.length) return false;
  const s = new Set(a);
  return b.every((v) => s.has(v));
}

export function MultiChoiceChips<T extends number | string>({
  label,
  options,
  value,
  onChange,
  quickPicks,
  hint,
  error,
}: Props<T>) {
  const { colors } = useAppTheme();
  const selected = new Set(value);
  const toggle = (v: T) => {
    // 保持選項原本的順序（不是點選順序），預覽與送出內容一致
    const next = selected.has(v) ? value.filter((x) => x !== v) : [...value, v];
    onChange(options.map((o) => o.value).filter((x) => next.includes(x)));
  };

  return (
    <View style={styles.box}>
      <AppText variant="captionStrong">{label}</AppText>
      <View style={styles.wrap}>
        {options.map((o) => {
          const checked = selected.has(o.value);
          const bg = checked ? colors.secondary : colors.card;
          const fg = checked ? colors.onSecondary : colors.text;
          return (
            <Pressable
              key={String(o.value)}
              accessibilityRole="checkbox"
              accessibilityLabel={o.a11y ?? o.label}
              accessibilityState={{ checked }}
              onPress={() => toggle(o.value)}
              onFocus={revealOnFocus}
              style={({ pressed }) => [
                styles.chip,
                { backgroundColor: bg, borderColor: checked ? bg : colors.border, opacity: pressed ? 0.75 : 1 },
              ]}>
              {checked ? <Check size={14} color={fg} /> : null}
              <AppText variant="captionStrong" color={fg} numberOfLines={1} maxFontSizeMultiplier={FontScaleCap.chip}>
                {o.label}
              </AppText>
            </Pressable>
          );
        })}
      </View>
      {quickPicks && quickPicks.length > 0 ? (
        <View style={styles.wrap}>
          {quickPicks.map((q) => {
            const active = sameSet(value, q.values);
            return (
              <Pressable
                key={q.label}
                accessibilityRole="button"
                accessibilityLabel={active ? `取消「${q.label}」` : `快速選取：${q.label}`}
                onPress={() => onChange(active ? [] : options.map((o) => o.value).filter((x) => q.values.includes(x)))}
                onFocus={revealOnFocus}
                style={({ pressed }) => [styles.quick, { borderColor: colors.border, opacity: pressed ? 0.6 : 1 }]}>
                <AppText variant="captionStrong" color="tint">
                  {active ? `取消${q.label}` : q.label}
                </AppText>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      {hint && !error ? (
        <AppText variant="caption" color="textSecondary">
          {hint}
        </AppText>
      ) : null}
      {error ? (
        <AppText variant="caption" color="danger" accessibilityRole="alert" accessibilityLiveRegion="polite">
          {error}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.xs },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  chip: {
    minHeight: MIN_TOUCH,
    minWidth: MIN_TOUCH,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  quick: {
    minHeight: MIN_TOUCH,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.pill,
    borderWidth: 1,
    borderStyle: 'dashed',
    justifyContent: 'center',
  },
});
