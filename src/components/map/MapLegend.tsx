import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';

interface MapLegendProps {
  markerColor?: string;
  countsKnown?: boolean;
  /** 件數還在第一次載入 */
  loading?: boolean;
}

/**
 * 首頁地圖圖例：縣市底色兩種＋縣市標記（顏色跟著時段篩選變，所以由呼叫端傳入）。
 * - 件數查不到時（countsKnown = false）地圖全是淡色，不放底色兩項：不然等於說每個縣市都「資料建置中」（ADR-0016）。
 * - 件數還在讀時（loading）整條先佔住位置、不畫也不唸：等件數回來才多一行，會把下面的縣市清單往下推（APP_SPEC §3.4）。
 */
export function MapLegend({ markerColor, countsKnown = true, loading = false }: MapLegendProps) {
  const { colors } = useAppTheme();
  const items = [
    ...(countsKnown || loading
      ? [
          { color: colors.mapHasData, label: '已有資料的縣市', round: false },
          { color: colors.mapLand, label: '資料建置中', round: false },
        ]
      : []),
    ...(markerColor ? [{ color: markerColor, label: '有收錄場地（未滿 10 個不顯示數字）', round: true }] : []),
  ];
  return (
    <View style={[styles.row, loading && styles.hidden]} accessibilityRole="summary" aria-hidden={loading}>
      {items.map((it) => (
        <View key={it.label} style={styles.item}>
          <View
            style={[
              styles.swatch,
              it.round && styles.round,
              { backgroundColor: it.color, borderColor: it.round ? colors.mapStroke : colors.border },
            ]}
          />
          <AppText variant="caption" color="textSecondary" style={styles.label}>
            {it.label}
          </AppText>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', columnGap: Spacing.lg, rowGap: Spacing.xs },
  item: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs, maxWidth: '100%' },
  // 字放大到一行放不下時換行，不跑出畫面
  label: { flexShrink: 1 },
  swatch: { width: 14, height: 14, borderRadius: 4, borderWidth: StyleSheet.hairlineWidth },
  round: { borderRadius: 7, borderWidth: 2 },
  hidden: { opacity: 0 },
});
