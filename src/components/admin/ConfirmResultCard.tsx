/**
 * 「確認資料仍正確」送出後的結果：逐筆列出確認好了、沒有成功（附下一步）、沒有送出。
 * 部分成功時，已確認的那幾筆確實存好了（每筆各自一個交易），畫面要講清楚，不能整頁顯示「失敗」。
 * 圖示＋文字一起表示結果，不只靠顏色。
 */
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CircleAlert, CircleCheck, Info, RotateCcw } from '@/components/common/icons';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import type { ConfirmResultRow, ConfirmSummary } from '@/lib/confirmFacts';

interface Props {
  summary: ConfirmSummary;
  rows: readonly ConfirmResultRow[];
  venueName: string;
  /** 有權限錯誤時的「重新登入」 */
  signOutAction: ReactNode;
  retrying: boolean;
  onBackToVenue: () => void;
  /** 有沒成功的才有：重新整理後把版本號沒變的那幾筆勾回去 */
  onRetry: (() => void) | null;
}

export function ConfirmResultCard({ summary, rows, venueName, signOutAction, retrying, onBackToVenue, onRetry }: Props) {
  const { colors } = useAppTheme();
  return (
    <View style={styles.box}>
      <Card>
        <View style={styles.box} accessibilityLiveRegion="polite">
          <View style={styles.row}>
            {summary.allConfirmed ? (
              <CircleCheck size={24} color={colors.primary} />
            ) : (
              <CircleAlert size={24} color={colors.warningText} />
            )}
            <AppText variant="heading" style={styles.flex} accessibilityRole="header">
              {summary.title}
            </AppText>
          </View>
          <AppText variant="body">{venueName}</AppText>
          {rows.map((r) => (
            <View key={r.key} style={styles.resultRow}>
              {r.status === 'confirmed' ? (
                <CircleCheck size={20} color={colors.legal} />
              ) : r.status === 'failed' ? (
                <CircleAlert size={20} color={colors.danger} />
              ) : (
                <Info size={20} color={colors.textSecondary} />
              )}
              <View style={styles.flex}>
                <AppText variant="bodyStrong">
                  {r.group ? `${r.group}：` : ''}
                  {r.title}
                </AppText>
                <AppText variant="caption" color={r.status === 'failed' ? 'danger' : 'textSecondary'}>
                  {r.text}
                </AppText>
              </View>
            </View>
          ))}
          {summary.confirmed > 0 ? (
            <AppText variant="caption" color="textSecondary">
              確認好的那幾筆：確認日期改成今天，內容沒有改。可信度依確認方式：電話、現場＝近期確認，官方公告＝官方確認。
            </AppText>
          ) : null}
          {signOutAction}
        </View>
      </Card>
      <Button label="回到場地" onPress={onBackToVenue} />
      {onRetry ? (
        <Button
          label="重新整理，再確認沒成功的"
          icon={RotateCcw}
          variant="outline"
          loading={retrying}
          disabled={retrying}
          accessibilityHint="重新讀取最新內容；內容沒變的那幾筆會幫你勾回去"
          onPress={onRetry}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  resultRow: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm },
  flex: { flex: 1 },
});
