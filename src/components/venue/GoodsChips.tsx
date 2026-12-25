/**
 * 常見／允許的攤販種類（唯讀標籤）。沒有資料時場地頁整張卡片不顯示（APP_SPEC §4.4「空狀態」），這裡不處理空清單。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import type { GoodsCategory } from '@/types/domain';

export function GoodsChips({ goods }: { goods: GoodsCategory[] }) {
  const { colors } = useAppTheme();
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
