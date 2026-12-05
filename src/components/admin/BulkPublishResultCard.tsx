/**
 * 「一次發佈草稿」送出後的結果：發佈了幾個、哪幾個沒有發佈與原因（伺服器寫的中文，原樣顯示）。
 * 部分成功時，發佈了的確實公開了（每個場地各自成功或失敗），畫面要講清楚，不能整頁顯示「失敗」。
 * 沒發佈的排在前面，可以「打開」那個場地處理（找不到的場地不給打開）；圖示＋文字一起表示結果，不只靠顏色。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CircleAlert, CircleCheck, List } from '@/components/common/icons';
import { CODE_TEXT, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import type { BulkPublishRow, BulkPublishSummary } from '@/lib/adminBulkPublish';

interface Props {
  summary: BulkPublishSummary;
  rows: readonly BulkPublishRow[];
  onOpenVenue: (venueId: string) => void;
  onBackToList: () => void;
}

export function BulkPublishResultCard({ summary, rows, onOpenVenue, onBackToList }: Props) {
  const { colors } = useAppTheme();
  return (
    <View style={styles.box}>
      <Card>
        <View style={styles.box} accessibilityLiveRegion="polite">
          <View style={styles.row}>
            {summary.allPublished ? (
              <CircleCheck size={24} color={colors.secondary} />
            ) : (
              <CircleAlert size={24} color={colors.warningText} />
            )}
            <AppText variant="heading" style={styles.flex} accessibilityRole="header">
              {summary.title}
            </AppText>
          </View>
          <AppText variant="body">{summary.message}</AppText>
        </View>
      </Card>
      <Card>
        <View style={styles.box}>
          {rows.map((r) => (
            <View key={r.id} style={styles.result}>
              <View style={styles.resultRow}>
                {r.ok ? (
                  <CircleCheck size={20} color={colors.legal} />
                ) : (
                  <CircleAlert size={20} color={colors.danger} />
                )}
                <View style={styles.flex}>
                  <AppText variant="bodyStrong">{r.name}</AppText>
                  {r.shortId ? (
                    <AppText variant="caption" color="textSecondary" style={CODE_TEXT}>
                      代碼 {r.shortId}
                    </AppText>
                  ) : null}
                  <AppText variant="caption" color={r.ok ? 'textSecondary' : 'danger'}>
                    {r.text}
                  </AppText>
                </View>
              </View>
              {r.canOpen ? (
                <Button
                  label="打開這個場地"
                  variant="outline"
                  accessibilityLabel={`打開這個場地：${r.name}`}
                  onPress={() => onOpenVenue(r.id)}
                />
              ) : null}
            </View>
          ))}
        </View>
      </Card>
      <Button label="回草稿清單" icon={List} onPress={onBackToList} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  result: { gap: Spacing.sm },
  resultRow: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm },
  flex: { flex: 1, gap: 2 },
});
