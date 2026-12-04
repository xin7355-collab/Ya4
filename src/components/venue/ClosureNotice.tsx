/**
 * 營業時段模組最下面的「近期休市」（APP_SPEC §4.4「未來 60 天內的休市：1/25–2/2 春節休市」）：
 * 今天起 60 天內的例外休市，一段一行「2/5（五）–2/9（二） 春節休市」，下面是公開說明。文字規則在 src/lib/closures.ts。
 * - 提醒色的底（warningBg／warningText，對比在 contrast.test.ts）：要去擺攤的那天剛好休市就是白跑一趟，
 *   不能和一般時段混在一起看漏。
 * - 每一段 VoiceOver 一次念完，日期念成「2027 年 2 月 5 日」（「2/5（五）」念出來是一串數字）。
 * - 說明是管理員寫的字：純文字顯示（CLAUDE.md §6）。
 * - 沒有要列的休市就整塊不出現（不寫「近期沒有休市」：資料庫沒有休市不代表一定照常，只代表沒有記錄）。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { CalendarOff } from '@/components/common/icons';
import { Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import type { ClosureLine } from '@/lib/closures';

export function ClosureNotice({ lines }: { lines: readonly ClosureLine[] }) {
  const { colors } = useAppTheme();
  if (lines.length === 0) return null;
  return (
    <View style={[styles.box, { backgroundColor: colors.warningBg }]}>
      <View style={styles.titleRow}>
        <CalendarOff size={20} color={colors.warningText} />
        <AppText variant="bodyStrong" color="warningText" accessibilityRole="header">
          近期休市
        </AppText>
      </View>
      {lines.map((line) => (
        <View key={line.id} style={styles.item} accessible accessibilityLabel={line.accessibilityLabel}>
          <AppText variant="body" color="warningText" tabular>
            {line.text}
          </AppText>
          {line.note ? (
            <AppText variant="caption" color="warningText">
              {line.note}
            </AppText>
          ) : null}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.sm, padding: Spacing.md, borderRadius: Radius.md },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  item: { gap: Spacing.xxs },
});
