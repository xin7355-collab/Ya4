/**
 * 營業時段：類型、週期、時間（跨午夜「17:00–翌日01:00」）、目前是否營業、期間。
 * 只列目前有效與未來才開始的時段（publicSessions）：已結束的時段（改時間後留下的舊時段、不開了的時段）是紀錄，
 * 攤販同時看到新舊兩種時間會以為兩種都有。
 * - 未來才開始的（「從某天起改」的新時段）標「自 2027/01/01 起」、不判斷營業中／休息中（還沒開始就說「休息中」會誤導）。
 * - 目前有效、有結束日的（之後要改時間或不開了）寫「到 2026/12/31 為止」。
 * - 場地暫停營業或已歇業時（showOpenStatus＝false）不標營業中／非營業時間：照時段算出「營業中」是錯的，
 *   場地頁最上面的橫幅已經說明這些是暫停前的資料。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Badge } from '@/components/common/Badge';
import { CalendarClock } from '@/components/common/icons';
import { OPEN_STATUS, SESSION_TYPES } from '@/constants/kinds';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { formatRecurrence, formatTimeRange, isSessionOpenAt, publicSessions, toTaipeiClock } from '@/lib/schedule';
import type { VenueSession } from '@/types/domain';

import { CredibilityBadge } from './CredibilityBadge';

export function SessionList({
  sessions,
  now,
  showOpenStatus = true,
}: {
  sessions: VenueSession[];
  /** 由畫面的共用時鐘傳入（useClock('minute')）：營業中每分鐘更新；不在這裡 new Date()，見 src/lib/clock.ts */
  now: Date;
  /** 場地暫停營業、已歇業時傳 false */
  showOpenStatus?: boolean;
}) {
  const { colors, isDark } = useAppTheme();
  const shown = publicSessions(sessions, toTaipeiClock(now).date);
  if (shown.length === 0) {
    return (
      <AppText variant="body" color="textSecondary">
        營業時段尚未提供。
      </AppText>
    );
  }
  return (
    <View style={styles.list}>
      {shown.map(({ session: s, upcoming, periodText }) => {
        const meta = SESSION_TYPES[s.sessionType];
        const Icon = meta.icon;
        const open = upcoming || !showOpenStatus ? null : isSessionOpenAt(s, now);
        return (
          <View key={s.id} style={[styles.item, { borderColor: colors.border }]}>
            <View style={styles.titleRow}>
              <Icon size={20} color={isDark ? meta.accentDark : meta.accent} />
              <AppText variant="bodyStrong" style={styles.flex}>
                {meta.label}
              </AppText>
              {upcoming && periodText ? (
                <Badge label={periodText} icon={CalendarClock} variant="outline" color={colors.accentText} />
              ) : null}
              {open === true ? <Badge label={OPEN_STATUS.open.label} color={OPEN_STATUS.open.solid} /> : null}
              {open === false ? <Badge label={OPEN_STATUS.closed.label} color={OPEN_STATUS.closed.solid} /> : null}
            </View>
            <AppText variant="body" tabular>
              {formatRecurrence(s.recurrence)}
              {'\u3000'}
              {formatTimeRange(s.opensAt, s.closesAt, s.closesNextDay)}
            </AppText>
            {!upcoming && periodText ? (
              <AppText variant="caption" color="textSecondary" tabular>
                {periodText}
              </AppText>
            ) : null}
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
            <CredibilityBadge
              level={s.verificationLevel}
              verifiedAt={s.verifiedAt}
              factType="venue_session"
              now={now}
              explain={{ source: s.source }}
            />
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
