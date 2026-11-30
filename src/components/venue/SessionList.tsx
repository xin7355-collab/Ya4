/**
 * 營業時段：類型、週期、時間（跨午夜「17:00–翌日01:00」）、目前是否營業。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Badge } from '@/components/common/Badge';
import { OPEN_STATUS, SESSION_TYPES } from '@/constants/kinds';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { formatRecurrence, formatTimeRange, isSessionOpenAt } from '@/lib/schedule';
import type { VenueSession } from '@/types/domain';

import { CredibilityBadge } from './CredibilityBadge';

export function SessionList({ sessions, now = new Date() }: { sessions: VenueSession[]; now?: Date }) {
  const { colors, isDark } = useAppTheme();
  if (sessions.length === 0) {
    return (
      <AppText variant="body" color="textSecondary">
        營業時段尚未提供。
      </AppText>
    );
  }
  return (
    <View style={styles.list}>
      {sessions.map((s) => {
        const meta = SESSION_TYPES[s.sessionType];
        const Icon = meta.icon;
        const open = isSessionOpenAt(s, now);
        return (
          <View key={s.id} style={[styles.item, { borderColor: colors.border }]}>
            <View style={styles.titleRow}>
              <Icon size={20} color={isDark ? meta.accentDark : meta.accent} />
              <AppText variant="bodyStrong" style={styles.flex}>
                {meta.label}
              </AppText>
              {open === true ? <Badge label={OPEN_STATUS.open.label} color={OPEN_STATUS.open.solid} /> : null}
              {open === false ? <Badge label={OPEN_STATUS.closed.label} color={OPEN_STATUS.closed.solid} /> : null}
            </View>
            <AppText variant="body">
              {formatRecurrence(s.recurrence)}　{formatTimeRange(s.opensAt, s.closesAt, s.closesNextDay)}
            </AppText>
            {s.note ? (
              <AppText variant="caption" color="textSecondary">
                {s.note}
              </AppText>
            ) : null}
            {s.recurrence.kind === 'lunar_monthly' ? (
              <AppText variant="caption" color="textSecondary">
                農曆日期請以主辦單位公告為準。
              </AppText>
            ) : null}
            <CredibilityBadge level={s.verificationLevel} verifiedAt={s.verifiedAt} factType="venue_session" now={now} />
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
