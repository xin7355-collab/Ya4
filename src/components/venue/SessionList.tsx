/**
 * 營業時段：類型、週期、時間（跨午夜「17:00–翌日01:00」）、目前是否營業、期間。
 * 只列目前有效與未來才開始的時段（publicSessions）：已結束的時段（改時間後留下的舊時段、不開了的時段）是紀錄，
 * 攤販同時看到新舊兩種時間會以為兩種都有。
 * - 未來才開始的（「從某天起改」的新時段）標「自 2027/01/01 起」、不判斷營業中／休息中（還沒開始就說「休息中」會誤導）。
 * - 目前有效、有結束日的（之後要改時間或不開了）寫「到 2026/12/31 為止」。
 * - 場地暫停營業或已歇業時（showOpenStatus＝false）不標營業中／非營業時間：照時段算出「營業中」是錯的，
 *   場地頁最上面的橫幅已經說明這些是暫停前的資料。
 * - 只知道是哪一種市場的（名冊只寫「早市」）：寫「營業日、營業時間還沒有資料」，下面的備註說類型是從哪裡知道的。
 * - 平日、假日分成兩個時段時平日在前；每個時段的備註一字不差時只在最後寫一次（publicSessions、sharedSessionNote）。
 * - 例外休市（APP_SPEC §4.4「未來 60 天內的休市」）：今天起 60 天內的列在最下面（ClosureNotice）；
 *   今天在休市期間，每個時段標「今天休市」，不標「營業中／非營業時間」（sessionOpenStatus）。
 * - 春節（newYear）：沒有登錄這次春節公告（休市或特別營業時間）的場地，除夕前 30 天起在時段下面提醒（NewYearNotice），除夕到初五每個時段標
 *   「春節請先確認」。連哪幾天、幾點都沒有資料的，沒有東西要提醒，不出現。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Badge } from '@/components/common/Badge';
import { CalendarClock } from '@/components/common/icons';
import { OPEN_STATUS, SESSION_TYPES } from '@/constants/kinds';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { closureLines } from '@/lib/closures';
import { type NewYearPeriod, newYearNotice } from '@/lib/newYear';
import {
  formatSessionWhen,
  isTypeOnlySession,
  publicSessions,
  sessionOpenStatus,
  sharedSessionNote,
  sharedSessionNoteText,
  toTaipeiClock,
} from '@/lib/schedule';
import type { VenueClosure, VenueSession } from '@/types/domain';

import { ClosureNotice } from './ClosureNotice';
import { CredibilityBadge } from './CredibilityBadge';
import { NewYearNotice } from './NewYearNotice';

export function SessionList({
  sessions,
  closures,
  newYear,
  now,
  showOpenStatus = true,
}: {
  sessions: VenueSession[];
  /** 例外休市（venue.closures；這版之前的快取沒有這欄時傳 []） */
  closures: readonly VenueClosure[];
  /** 這個場地要先確認的春節期間（newYearToConfirm；不用提醒、暫停營業、已歇業時傳 null） */
  newYear: NewYearPeriod | null;
  /** 由畫面的共用時鐘傳入（useClock('minute')）：營業中每分鐘更新；不在這裡 new Date()，見 src/lib/clock.ts */
  now: Date;
  /** 場地暫停營業、已歇業時傳 false */
  showOpenStatus?: boolean;
}) {
  const { colors, isDark } = useAppTheme();
  const today = toTaipeiClock(now).date;
  const shown = publicSessions(sessions, today);
  // 沒有時段也照樣列休市（休市是整個場地的事，與有沒有記錄時段無關）
  const closureNotice = <ClosureNotice lines={closureLines(closures, today)} />;
  if (shown.length === 0) {
    return (
      <View style={styles.list}>
        <AppText variant="body" color="textSecondary">
          營業時段尚未提供。
        </AppText>
        {closureNotice}
      </View>
    );
  }
  const sharedNote = sharedSessionNote(shown.map(({ session }) => session));
  return (
    <View style={styles.list}>
      {shown.map(({ session: s, upcoming, periodText }, i) => {
        const meta = SESSION_TYPES[s.sessionType];
        const Icon = meta.icon;
        const status = upcoming || !showOpenStatus ? null : sessionOpenStatus(s, now, closures, newYear);
        return (
          <View key={s.id} style={[styles.item, i < shown.length - 1 && [styles.divided, { borderColor: colors.border }]]}>
            <View style={styles.titleRow}>
              <View style={styles.name}>
                <Icon size={20} color={isDark ? meta.accentDark : meta.accent} />
                <AppText variant="bodyStrong" style={styles.nameText}>
                  {meta.label}
                </AppText>
              </View>
              {upcoming && periodText ? (
                <Badge label={periodText} icon={CalendarClock} variant="outline" color={colors.accentText} />
              ) : null}
              {status ? <Badge label={OPEN_STATUS[status].label} color={OPEN_STATUS[status].solid} /> : null}
            </View>
            <AppText variant="body" tabular>
              {formatSessionWhen(s, '\u3000')}
            </AppText>
            {!upcoming && periodText ? (
              <AppText variant="caption" color="textSecondary" tabular>
                {periodText}
              </AppText>
            ) : null}
            {s.note && !sharedNote ? (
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
      {sharedNote ? (
        <AppText variant="caption" color="textSecondary">
          {sharedSessionNoteText(sharedNote, shown.length)}
        </AppText>
      ) : null}
      {shown.some(({ session: s }) => !isTypeOnlySession(s)) ? <NewYearNotice notice={newYearNotice(newYear, today)} /> : null}
      {closureNotice}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: Spacing.md },
  item: { gap: Spacing.xs },
  // 分隔線只畫在兩個時段之間：最後一個下面也畫的話，看起來像還有一段沒顯示出來
  divided: { paddingBottom: Spacing.md, borderBottomWidth: StyleSheet.hairlineWidth },
  // 字放大到「早市」和「非營業時間」一行放不下時，徽章換到下一行，不跑出卡片
  titleRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: Spacing.sm, rowGap: Spacing.xs },
  name: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, flexGrow: 1, flexShrink: 1, maxWidth: '100%' },
  nameText: { flexShrink: 1 },
});
