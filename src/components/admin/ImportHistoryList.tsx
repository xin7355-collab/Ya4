/**
 * 「最近的匯入」（新到舊 10 筆）：狀態、各類列數，以及能做的事——
 * 匯入到一半的可以「繼續匯入」或「停止」；還沒開始匯入的（上傳到一半、App 被關掉）只能「放棄」後重新選檔案；
 * 結束的可以「看結果」。放棄前的確認對話框在畫面（cancelConfirmText 說清楚哪些會留著）。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CirclePause, Eye, RotateCcw } from '@/components/common/icons';
import { SectionHeader } from '@/components/common/SectionHeader';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { batchCountsText, batchStatusView, batchTitle, stopImportLabel, type ImportBatchSummary } from '@/lib/adminImport';

interface Props {
  batches: readonly ImportBatchSummary[];
  /** 正在放棄或繼續的批次 */
  busyId: string | null;
  onResume: (b: ImportBatchSummary) => void;
  onCancel: (b: ImportBatchSummary) => void;
  onOpen: (b: ImportBatchSummary) => void;
}

function BatchItem({ batch, busy, onResume, onCancel, onOpen }: Omit<Props, 'batches' | 'busyId'> & { batch: ImportBatchSummary; busy: boolean }) {
  const { colors } = useAppTheme();
  const view = batchStatusView(batch);
  const toneColor = view.tone === 'done' ? colors.secondary : view.tone === 'warning' ? colors.warningText : colors.legalUnknown;
  return (
    <View style={[styles.item, { borderColor: colors.border }]}>
      <AppText variant="bodyStrong">{batchTitle(batch)}</AppText>
      {batch.sourceTitle ? (
        <AppText variant="caption" color="textSecondary">
          來源：{batch.sourceTitle}
        </AppText>
      ) : null}
      <View style={styles.row}>
        <Badge label={view.label} color={toneColor} variant="outline" />
      </View>
      <AppText variant="caption" color="textSecondary">
        {batchCountsText(batch)}
      </AppText>
      {view.canResume ? (
        <Button label="繼續匯入" icon={RotateCcw} disabled={busy} onPress={() => onResume(batch)} />
      ) : null}
      {view.canCancel ? (
        <Button
          label={batch.status === 'applying' ? stopImportLabel(batch.entityType, '停止') : '放棄（刪掉這次上傳）'}
          icon={CirclePause}
          variant="outline"
          loading={busy}
          disabled={busy}
          onPress={() => onCancel(batch)}
        />
      ) : null}
      {!view.canResume && !view.canCancel ? (
        <Button label="看結果" icon={Eye} variant="outline" onPress={() => onOpen(batch)} />
      ) : null}
    </View>
  );
}

export function ImportHistoryList({ batches, busyId, onResume, onCancel, onOpen }: Props) {
  return (
    <Card>
      <SectionHeader title="最近的匯入" subtitle="App 被關掉或斷線時，可以在這裡接著做" />
      {batches.length === 0 ? (
        <AppText variant="body" color="textSecondary">
          還沒有匯入過。
        </AppText>
      ) : (
        <View style={styles.list}>
          {batches.map((b) => (
            <BatchItem key={b.id} batch={b} busy={busyId === b.id} onResume={onResume} onCancel={onCancel} onOpen={onOpen} />
          ))}
        </View>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  list: { gap: Spacing.md },
  item: { gap: Spacing.xs, paddingTop: Spacing.md, borderTopWidth: StyleSheet.hairlineWidth },
  row: { flexDirection: 'row' },
});
