/**
 * 一行「欄名＋內容」：招商（RecruitmentItem）與攤位怎麼申請（StallApplicationGuide）共用。沒有內容就不畫。
 * 字放大到欄名旁邊放不下一個日期時，內容換到欄名下一行、用整行寬；不然「2026/12/28」會從中間斷開。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Spacing } from '@/constants/theme';
import { useFontScale } from '@/hooks/useFontScale';
import { scaledNumberWidth } from '@/lib/numberText';

/** 一個日期「2026/12/28」有多寬（16pt；網頁版實測 95pt，多留 5pt） */
const DATE_WIDTH = 100;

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
  const fontScale = useFontScale();
  if (!value) return null;
  return (
    <View style={styles.line}>
      <AppText variant="caption" color="textSecondary" style={styles.label}>
        {label}
      </AppText>
      <AppText variant={strong ? 'bodyStrong' : 'body'} tabular={tabular} style={[styles.value, { flexBasis: scaledNumberWidth(DATE_WIDTH, fontScale) }]}>
        {value}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', flexWrap: 'wrap', columnGap: Spacing.sm, alignItems: 'flex-start' },
  label: { minWidth: 64, paddingTop: 3 },
  value: { flexGrow: 1, flexShrink: 1 },
});
