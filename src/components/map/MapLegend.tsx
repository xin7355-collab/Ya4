import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';

/** 首頁地圖圖例 */
export function MapLegend() {
  const { colors } = useAppTheme();
  const items = [
    { color: colors.mapPilot, label: '試點縣市（臺中市）' },
    { color: colors.mapLand, label: '資料建置中' },
  ];
  return (
    <View style={styles.row} accessibilityRole="summary">
      {items.map((it) => (
        <View key={it.label} style={styles.item}>
          <View style={[styles.swatch, { backgroundColor: it.color, borderColor: colors.border }]} />
          <AppText variant="caption" color="textSecondary">
            {it.label}
          </AppText>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', columnGap: Spacing.lg, rowGap: Spacing.xs },
  item: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs },
  swatch: { width: 14, height: 14, borderRadius: 4, borderWidth: StyleSheet.hairlineWidth },
});
