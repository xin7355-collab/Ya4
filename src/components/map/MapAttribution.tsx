/**
 * 地圖出處（CLAUDE.md §8、DESIGN §6.1）：畫行政區界的地圖下方一定要有，11pt、text.secondary、靠右，可換行。
 * 放在地圖畫布外：放進畫布會壓到南部縣市或「附近」按鈕。完整標示在「關於」頁（MAP_ATTRIBUTION_FULL）。
 */
import { StyleSheet } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { MAP_ATTRIBUTION_SHORT } from '@/constants/attribution';
import { Spacing } from '@/constants/theme';

export function MapAttribution() {
  return (
    <AppText variant="caption" color="textSecondary" style={styles.attribution}>
      {MAP_ATTRIBUTION_SHORT}
    </AppText>
  );
}

const styles = StyleSheet.create({
  attribution: { fontSize: 11, lineHeight: 16, marginTop: Spacing.xs, textAlign: 'right', alignSelf: 'stretch' },
});
