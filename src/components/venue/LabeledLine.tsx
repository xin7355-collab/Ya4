/** 一行「欄名＋內容」：招商（RecruitmentItem）與公有市場的申請說明（StallApplicationGuide）共用。沒有內容就不畫 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Spacing } from '@/constants/theme';

export function LabeledLine({
  label,
  value,
  tabular,
  strong,
}: {
  label: string;
  value: string | null | undefined;
  tabular?: boolean;
  strong?: boolean;
}) {
  if (!value) return null;
  return (
    <View style={styles.line}>
      <AppText variant="caption" color="textSecondary" style={styles.label}>
        {label}
      </AppText>
      <AppText variant={strong ? 'bodyStrong' : 'body'} tabular={tabular} style={styles.value}>
        {value}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', gap: Spacing.sm, alignItems: 'flex-start' },
  label: { width: 64, paddingTop: 3 },
  value: { flex: 1 },
});
