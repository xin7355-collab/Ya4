/**
 * 清單／地圖切換（兩者共用同一份查詢結果，切換不發新請求）。
 */
import { List, MapIcon } from '@/components/common/icons';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { FontScaleCap } from '@/constants/fontScale';
import { MIN_TOUCH, Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import type { FindViewMode } from '@/store/find';

/** 項目視覺高 40pt，上下用 hitSlop 補到 44pt（HIG 觸控目標） */
const ITEM_HEIGHT = MIN_TOUCH - 4;
const HIT = (MIN_TOUCH - ITEM_HEIGHT) / 2;
const HIT_SLOP = { top: HIT, bottom: HIT };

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
            // react-native-web 0.21 不把 accessibilityState 轉成 aria-*；網頁版要靠 aria-selected 才念得出「已選取」
            aria-selected={on}
            accessibilityLabel={`${o.label}模式`}
            onPress={() => onChange(o.key)}
            hitSlop={HIT_SLOP}
            style={[styles.item, on && { backgroundColor: colors.secondary }]}>
            <Icon size={16} color={on ? colors.onSecondary : colors.text} />
            <AppText variant="captionStrong" color={on ? colors.onSecondary : colors.text} maxFontSizeMultiplier={FontScaleCap.chip}>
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
    minHeight: ITEM_HEIGHT,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
  },
});
