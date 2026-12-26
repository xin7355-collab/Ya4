/**
 * 營業時段下面的春節提醒：這個場地沒有登錄這次春節的公告，過年那幾天照平常時段算不準（APP_SPEC §4.4）。
 * 什麼時候出現、寫什麼在 src/lib/newYear.ts。樣子和「近期休市」一樣（提醒色的底）：都是「那幾天去之前要先看」。
 * VoiceOver 一次念完，日期念成「2027 年 2 月 5 日」。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { CalendarClock } from '@/components/common/icons';
import { Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import type { NewYearNoticeText } from '@/lib/newYear';

import { ClosureLineText } from './ClosureNotice';

export function NewYearNotice({ notice }: { notice: NewYearNoticeText | null }) {
  const { colors } = useAppTheme();
  if (notice === null) return null;
  return (
    <View style={[styles.box, { backgroundColor: colors.warningBg }]}>
      <View style={styles.titleRow}>
        <CalendarClock size={20} color={colors.warningText} />
        <AppText variant="bodyStrong" color="warningText" accessibilityRole="header" style={styles.title}>
          {notice.title}
        </AppText>
      </View>
      <View style={styles.item} accessible accessibilityLabel={notice.spoken}>
        <ClosureLineText line={notice} color="warningText" />
        <AppText variant="caption" color="warningText">
          {notice.body}
        </AppText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.sm, padding: Spacing.md, borderRadius: Radius.md },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  title: { flexShrink: 1 },
  item: { gap: Spacing.xxs },
});
