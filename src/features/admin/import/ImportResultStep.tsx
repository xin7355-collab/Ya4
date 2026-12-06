/**
 * CSV 匯入第 4 步：結果。數字與錯誤列以伺服器為準（admin_get_import_batch），不用手機上的進度加總。
 * 名稱：這次在手機上選的檔案才查得到（列號 → 名稱；攤位費另外補上整個方案的列號）；
 * 從「最近的匯入」打開時沒有檔案，只顯示伺服器記的列號。
 */
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ImportResultView } from '@/components/admin/ImportResultView';
import { AppText } from '@/components/common/AppText';
import { ListSkeleton } from '@/components/common/Skeleton';
import { Spacing } from '@/constants/theme';
import { AdminErrorCard } from '@/features/admin/AdminErrorCard';
import { useImportBatchDetail } from '@/features/admin/useAdminImport';
import { estimatedVenueHint, importIssuesCsv, importOutcome, outcomeIssues } from '@/lib/adminImport';
import {
  IMPORT_KINDS,
  preparedEstimatedRows,
  preparedIssues,
  preparedNames,
  preparedRowNos,
  type PreparedImport,
} from '@/lib/importKinds';
import { shareCsv } from '@/services/files/shareCsv';

interface Props {
  batchId: string;
  /** 這次選的檔案（從「最近的匯入」打開時是 null） */
  prepared: PreparedImport | null;
  onImportAnother: () => void;
}

export function ImportResultStep({ batchId, prepared, onImportAnother }: Props) {
  const detail = useImportBatchDetail(batchId);
  const [shareError, setShareError] = useState<string | null>(null);
  const outcome = useMemo(
    () =>
      detail.data
        ? importOutcome(
            detail.data,
            preparedNames(prepared),
            prepared ? preparedIssues(prepared) : [],
            preparedRowNos(prepared),
          )
        : null,
    [detail.data, prepared],
  );

  if (detail.isPending) return <ListSkeleton rows={3} />;
  if (!outcome) return <AdminErrorCard error={detail.error} action="load" onRetry={() => void detail.refetch()} />;

  const shareIssues = () => {
    setShareError(null);
    shareCsv('import-issues.csv', importIssuesCsv(outcomeIssues(outcome))).catch(() =>
      setShareError('分享不了。可以截圖這個畫面，照原因修改檔案。'),
    );
  };

  return (
    <View style={styles.box}>
      <ImportResultView
        outcome={outcome}
        onOpenVenue={(id) => router.push({ pathname: '/manage/[id]', params: { id } })}
        onShareIssues={shareIssues}
        onNext={() =>
          IMPORT_KINDS[outcome.entityType].nextStep === 'draftVenues'
            ? router.push({ pathname: '/manage', params: { status: 'draft' } })
            : router.push('/manage/stale')
        }
        onPublishDrafts={() => router.push('/manage/publish')}
        onImportAnother={onImportAnother}
        estimatedHint={estimatedVenueHint(outcome, preparedEstimatedRows(prepared))}
        onOpenEstimated={() => router.push({ pathname: '/manage', params: { needs: 'location' } })}
      />
      {shareError ? (
        <AppText variant="body" color="danger" accessibilityRole="alert">
          {shareError}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
});
