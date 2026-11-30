/**
 * 清單／地圖切換（兩者共用同一份查詢結果，切換不發新請求）。
 */
import { List, MapIcon } from '@/components/common/icons';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { MIN_TOUCH, Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import type { FindViewMode } from '@/store/find';

const OPTIONS = [
  { key: 'list', label: '清單', icon: List },
  { key: 'map', label: '地圖', icon: MapIcon },
] as const;

export function ViewToggle({ mode, onChange }: { mode: FindViewMode; onChange: (m: FindViewMode) => void }) {
  const { colors } = useAppTheme();
  return (
    <View
      accessibilityRole="tablist"
      style={[styles.wrap, { backgroundColor: colors.surfaceMuted, borderColor: colors.border }]}>
      {OPTIONS.map((o) => {
        const on = mode === o.key;
        const Icon = o.icon;
        return (
          <Pressable
            key={o.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={`${o.label}模式`}
            onPress={() => onChange(o.key)}
            style={[styles.item, on && { backgroundColor: colors.secondary }]}>
            <Icon size={16} color={on ? colors.onSecondary : colors.text} />
            <AppText variant="captionStrong" color={on ? colors.onSecondary : colors.text} maxFontSizeMultiplier={1.5}>
              {o.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', borderRadius: Radius.pill, borderWidth: 1, padding: 2, gap: 2 },
  item: {
    minHeight: MIN_TOUCH - 4,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
  },
});
