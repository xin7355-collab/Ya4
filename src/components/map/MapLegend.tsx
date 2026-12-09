import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';

/**
 * 首頁地圖圖例：縣市底色兩種＋縣市標記（顏色跟著時段篩選變，所以由呼叫端傳入）。
 * 件數還沒取得時（countsKnown = false）地圖全是淡色，不放底色兩項：不然等於說每個縣市都「資料建置中」（ADR-0016）。
 */
export function MapLegend({ markerColor, countsKnown = true }: { markerColor?: string; countsKnown?: boolean }) {
  const { colors } = useAppTheme();
  const items = [
    ...(countsKnown
      ? [
          { color: colors.mapHasData, label: '已有資料的縣市', round: false },
          { color: colors.mapLand, label: '資料建置中', round: false },
        ]
      : []),
    ...(markerColor ? [{ color: markerColor, label: '有收錄場地（未滿 10 個只顯示圓點）', round: true }] : []),
  ];
  return (
    <View style={styles.row} accessibilityRole="summary">
      {items.map((it) => (
        <View key={it.label} style={styles.item}>
          <View
            style={[
              styles.swatch,
              it.round && styles.round,
              { backgroundColor: it.color, borderColor: it.round ? colors.mapStroke : colors.border },
            ]}
          />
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
  round: { borderRadius: 7, borderWidth: 2 },
});
