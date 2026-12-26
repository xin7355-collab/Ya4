/**
 * 營業時段模組最下面的「近期休市」（APP_SPEC §4.4「未來 60 天內的休市：1/25–2/2 春節休市」）：
 * 今天起 60 天內的例外休市，一段一行「2/5（五）–2/9（二） 春節休市」，下面是公開說明；每一段的說明都一樣時
 * （市場處公布的整年休市日）只在最後寫一次。文字規則在 src/lib/closures.ts。
 * - 提醒色的底（warningBg／warningText，對比在 contrast.test.ts）：要去擺攤的那天剛好休市就是白跑一趟，
 *   不能和一般時段混在一起看漏。
 * - 每一段 VoiceOver 一次念完，日期念成「2027 年 2 月 5 日」（「2/5（五）」念出來是一串數字）。
 * - 一行放不下時在日期或原因前面換行，不把「春節休市」拆成兩半（ClosureLineText，管理頁的休市卡片共用）。
 * - 說明是別人寫的字（管理員、公告）：純文字顯示（CLAUDE.md §6）。
 * - 沒有要列的休市就整塊不出現（不寫「近期沒有休市」：資料庫沒有休市不代表一定照常，只代表沒有記錄）。
 */
import { StyleSheet, View } from 'react-native';

import { AppText, type AppTextProps } from '@/components/common/AppText';
import { CalendarOff } from '@/components/common/icons';
import { Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { sharedClosureNote, sharedClosureNoteText, type ClosureLine } from '@/lib/closures';

/** 一段休市的「哪幾天＋什麼原因」：每一塊（開始日、最後一天、原因）自己不換行，放不下就整塊到下一行 */
export function ClosureLineText({ line, color }: { line: Pick<ClosureLine, 'parts'>; color?: AppTextProps['color'] }) {
  return (
    <View style={styles.line}>
      {line.parts.map((part) => (
        <AppText key={part} variant="body" color={color} tabular>
          {part}
        </AppText>
      ))}
    </View>
  );
}

export function ClosureNotice({ lines }: { lines: readonly ClosureLine[] }) {
  const { colors } = useAppTheme();
  if (lines.length === 0) return null;
  const sharedNote = sharedClosureNote(lines);
  return (
    <View style={[styles.box, { backgroundColor: colors.warningBg }]}>
      <View style={styles.titleRow}>
        <CalendarOff size={20} color={colors.warningText} />
        <AppText variant="bodyStrong" color="warningText" accessibilityRole="header" style={styles.title}>
          近期休市
        </AppText>
      </View>
      {lines.map((line) => (
        <View
          key={line.id}
          style={styles.item}
          accessible
          accessibilityLabel={sharedNote ? line.spoken : line.accessibilityLabel}>
          <ClosureLineText line={line} color="warningText" />
          {line.note && !sharedNote ? (
            <AppText variant="caption" color="warningText">
              {line.note}
            </AppText>
          ) : null}
        </View>
      ))}
      {sharedNote ? (
        <AppText variant="caption" color="warningText">
          {sharedClosureNoteText(sharedNote, lines.length)}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.sm, padding: Spacing.md, borderRadius: Radius.md },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  title: { flexShrink: 1 },
  item: { gap: Spacing.xxs },
  line: { flexDirection: 'row', flexWrap: 'wrap' },
});
