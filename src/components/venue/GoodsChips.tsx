import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import type { GoodsCategory } from '@/types/domain';

/** 常見/允許的攤販種類（唯讀標籤） */
export function GoodsChips({ goods }: { goods: GoodsCategory[] }) {
  const { colors } = useAppTheme();
  if (goods.length === 0) {
    return (
      <AppText variant="body" color="textSecondary">
        尚未提供。
      </AppText>
    );
  }
  return (
    <View style={styles.wrap}>
      {goods.map((g) => (
        <View key={g.code} style={[styles.chip, { backgroundColor: colors.surfaceMuted, borderColor: colors.border }]}>
          <AppText variant="caption">{g.name}</AppText>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.xs },
  chip: {
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.xs,
    borderRadius: Radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
