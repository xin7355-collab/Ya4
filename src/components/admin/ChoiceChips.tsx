/**
 * 單選的 chip 群組（新增場地表單用）：標籤在上、選項自動換行、錯誤訊息用 alert 角色即時唸出。
 * 觸控高度沿用 Chip（≥ 44pt）；選取狀態寫在 accessibilityState，VoiceOver 會唸「已選取」。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Chip } from '@/components/common/Chip';
import type { LucideIcon } from '@/components/common/icons';
import { Spacing } from '@/constants/theme';

export interface ChoiceOption<T extends string> {
  value: T;
  label: string;
  icon?: LucideIcon;
  hint?: string;
}

interface Props<T extends string> {
  label: string;
  options: readonly ChoiceOption<T>[];
  value: T | null;
  onChange: (value: T) => void;
  hint?: string | null;
  error?: string | null;
}

export function ChoiceChips<T extends string>({ label, options, value, onChange, hint, error }: Props<T>) {
  return (
    <View style={styles.box} accessibilityRole="radiogroup" accessibilityLabel={label}>
      <AppText variant="captionStrong">{label}</AppText>
      <View style={styles.wrap}>
        {options.map((o) => (
          <Chip
            key={o.value}
            label={o.label}
            icon={o.icon}
            selected={o.value === value}
            accessibilityHint={o.hint}
            onPress={() => onChange(o.value)}
          />
        ))}
      </View>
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
});
