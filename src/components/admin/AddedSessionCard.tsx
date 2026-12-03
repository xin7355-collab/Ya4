/**
 * 新增營業時段成功：顯示伺服器實際存下來的內容（整理過的營業日、翌日、可信度），不是表單上打的字。
 * 例：選了 7 天會顯示「每天」，讓創辦人確認存進去的就是他要的。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CircleCheck, CirclePlus } from '@/components/common/icons';
import { CREDIBILITY, SESSION_TYPES } from '@/constants/kinds';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { credibilityLabel } from '@/lib/freshness';
import { formatRecurrence, formatTimeRange } from '@/lib/schedule';
import type { AddedSession } from '@/lib/sessionInput';

interface Props {
  session: AddedSession;
  venueName: string;
  onAddAnother: () => void;
  onBackToVenue: () => void;
}

export function AddedSessionCard({ session, venueName, onAddAnother, onBackToVenue }: Props) {
  const { colors } = useAppTheme();
  // 剛確認過＝fresh：官方公告 → 官方確認；電話、現場 → 近期確認（與場地頁的徽章同一套規則）
  const level = CREDIBILITY[credibilityLabel(session.verificationLevel, 'fresh')].label;
  return (
    <View style={styles.box}>
      <Card>
        <View style={styles.box} accessibilityLiveRegion="polite">
          <View style={styles.row}>
            <CircleCheck size={24} color={colors.primary} />
            <AppText variant="heading" style={styles.flex} accessibilityRole="header">
              已新增「{SESSION_TYPES[session.sessionType].label}」時段
            </AppText>
          </View>
          <AppText variant="body">{venueName}</AppText>
          <AppText variant="bodyStrong" tabular>
            {formatRecurrence(session.recurrence)}・{formatTimeRange(session.opensAt, session.closesAt, session.closesNextDay)}
          </AppText>
          {session.note ? (
            <AppText variant="body" color="textSecondary">
              備註：{session.note}
            </AppText>
          ) : null}
          <AppText variant="caption" color="textSecondary">
            可信度：{level}・確認時間是現在
          </AppText>
        </View>
      </Card>
      <Button label="再新增一個時段" icon={CirclePlus} onPress={onAddAnother} />
      <Button label="回到場地" variant="outline" onPress={onBackToVenue} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  flex: { flex: 1 },
});
