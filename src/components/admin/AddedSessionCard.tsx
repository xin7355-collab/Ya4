/**
 * 新增（或修改、結束）營業時段成功：顯示伺服器實際存下來的內容（整理過的營業日、翌日、可信度），不是表單上打的字。
 * 例：選了 7 天會顯示「每天」，讓創辦人確認存進去的就是他要的。
 * 修改／結束時另外寫出原本的時段怎麼了、攤販會看到什麼（outcome，src/lib/sessionReplace.ts），不給「再新增一個時段」。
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
  /** 沒給就不顯示「再新增一個時段」（修改、結束） */
  onAddAnother?: () => void;
  onBackToVenue: () => void;
  /** 預設「已新增『夜市』時段」 */
  title?: string;
  /** 修改、結束的說明（一行一句） */
  outcome?: readonly string[];
}

export function AddedSessionCard({ session, venueName, onAddAnother, onBackToVenue, title, outcome }: Props) {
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
              {title ?? `已新增「${SESSION_TYPES[session.sessionType].label}」時段`}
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
          {outcome?.map((line) => (
            <AppText key={line} variant="body" tabular>
              {line}
            </AppText>
          ))}
          <AppText variant="caption" color="textSecondary">
            可信度：{level}・確認時間是現在
          </AppText>
        </View>
      </Card>
      {onAddAnother ? <Button label="再新增一個時段" icon={CirclePlus} onPress={onAddAnother} /> : null}
      <Button label="回到場地" variant="outline" onPress={onBackToVenue} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  flex: { flex: 1 },
});
