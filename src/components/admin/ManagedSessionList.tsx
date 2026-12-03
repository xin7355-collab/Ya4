/**
 * 場地管理頁的營業時段清單：類型、營業日、時間、備註、幾天前確認。
 * 與公開場地頁（components/venue/SessionList）不同：這裡要看的是「資料新不新」，
 * 所以顯示「N 天前確認（要更新）」而不是「營業中」；已結束的時段排在最後並標「已結束」，不算進上線門檻。
 * 已結束的不用降低透明度表示：淡化會讓文字對比不到 4.5:1，改用徽章＋排序。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Badge } from '@/components/common/Badge';
import { SESSION_TYPES } from '@/constants/kinds';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { isPeriodEnded, isVerifiedStale, verifiedAgoText } from '@/lib/adminVenueList';
import { formatRecurrence, formatTimeRange } from '@/lib/schedule';
import type { VenueSession } from '@/types/domain';

interface Props {
  sessions: readonly VenueSession[];
  now: Date;
}

export function ManagedSessionList({ sessions, now }: Props) {
  const { colors, isDark } = useAppTheme();
  if (sessions.length === 0) {
    return (
      <AppText variant="body" color="textSecondary">
        還沒有營業時段。
      </AppText>
    );
  }
  // 目前有效的在前、已結束的在後；同一組內保持原本順序（sort 是穩定排序）
  const rows = sessions
    .map((s) => ({ s, ended: isPeriodEnded(s, now) }))
    .sort((a, b) => Number(a.ended) - Number(b.ended));
  return (
    <View style={styles.list}>
      {rows.map(({ s, ended }) => {
        const meta = SESSION_TYPES[s.sessionType];
        const Icon = meta.icon;
        // 已結束的時段不需要再確認：不加「（要更新）」、也不用警告色
        const ago = verifiedAgoText(s.verifiedAt, now, !ended);
        const warn = !ended && isVerifiedStale(s.verifiedAt, now);
        return (
          <View key={s.id} style={[styles.item, { borderColor: colors.border }]}>
            <View style={styles.titleRow}>
              <Icon size={20} color={isDark ? meta.accentDark : meta.accent} />
              <AppText variant="bodyStrong" style={styles.flex}>
                {meta.label}
              </AppText>
              {ended ? <Badge label="已結束" variant="outline" color={colors.textSecondary} /> : null}
            </View>
            <AppText variant="body" tabular>
              {formatRecurrence(s.recurrence)}・{formatTimeRange(s.opensAt, s.closesAt, s.closesNextDay)}
            </AppText>
            {s.note ? (
              <AppText variant="caption" color="textSecondary">
                {s.note}
              </AppText>
            ) : null}
            <AppText variant="caption" color={warn ? 'warningText' : 'textSecondary'}>
              {ago}
            </AppText>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: Spacing.md },
  item: { gap: Spacing.xs, paddingBottom: Spacing.md, borderBottomWidth: StyleSheet.hairlineWidth },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  flex: { flex: 1 },
});
