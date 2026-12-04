/**
 * CSV 匯入第 2 步：預覽（摘要、地圖、前 20 列、不會匯入的列）＋資料來源＋「開始匯入」。
 *
 * - 資料名稱預設用檔名（去掉 .csv），可以改
 * - 「開始匯入」先檢查資料來源（與伺服器相同的規則），再跳確認對話框（寫出要匯入幾列、都是草稿）；
 *   對話框還開著時再按不會再跳一個（asking），連按兩下不會建出兩個批次
 * - 開始匯入不自動重試：斷線時可能已經建好一個沒有資料的匯入，錯誤訊息說明到「最近的匯入」放棄
 * - 成功後由畫面接著上傳與套用（onStarted）
 */
import { useRef, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';

import { SHARE_PLAN_ISSUES_LABEL } from '@/components/admin/ImportIssueList';
import { ImportPreviewView } from '@/components/admin/ImportPreviewView';
import { ImportSourceFields } from '@/components/admin/ImportSourceFields';
import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CirclePlus, ExternalLink, Inbox } from '@/components/common/icons';
import { SectionHeader } from '@/components/common/SectionHeader';
import { Spacing } from '@/constants/theme';
import { ReLoginButton } from '@/features/admin/AdminErrorCard';
import { useStartImport } from '@/features/admin/useAdminImport';
import {
  emptyImportSourceForm,
  importFileName,
  importIssuesCsv,
  IMPORT_BATCH_ROWS,
  newImportRun,
  sourceTitleFromFileName,
  validateImportSource,
  type ImportRowPayload,
  type ImportRun,
  type ImportSourceForm,
} from '@/lib/adminImport';
import { adminErrorInfo } from '@/lib/adminError';
import { chunkRows } from '@/lib/importCsvShared';
import { importMapPoints, type VenueImportPlan } from '@/lib/importVenueCsv';
import { shareCsv } from '@/services/files/shareCsv';

interface Props {
  fileName: string | null;
  /**
   * 選到的檔案。地圖點與預設的資料名稱只在第一次 render 時算：選了另一個檔案時，
   * 畫面（ImportScreen）要用新的 key 重新建立這個元件，不然會留著上一個檔案的地圖與名稱
   */
  plan: VenueImportPlan;
  /** 正在選檔（「重新選檔案」停用，避免同時開兩個選檔器） */
  picking: boolean;
  onPickAgain: () => void;
  onStarted: (run: ImportRun<ImportRowPayload>) => void;
}

export function ImportPreviewStep({ fileName, plan, picking, onPickAgain, onStarted }: Props) {
  const start = useStartImport();
  const [mapPoints] = useState(() => importMapPoints(plan));
  const [form, setForm] = useState<ImportSourceForm>(() => ({
    ...emptyImportSourceForm(),
    title: sourceTitleFromFileName(fileName),
  }));
  const [showErrors, setShowErrors] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const asking = useRef(false);

  const validation = validateImportSource(form);
  const errors = validation.ok ? {} : validation.errors;
  const errorInfo = start.error ? adminErrorInfo(start.error, 'start_import') : null;
  const count = plan.rows.length;

  const change = (patch: Partial<ImportSourceForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    if (start.isError) start.reset();
  };

  const submit = () => {
    setShowErrors(true);
    if (!validation.ok || count === 0 || start.isPending || asking.current) return;
    const { source } = validation;
    asking.current = true;
    const done = () => {
      asking.current = false;
    };
    Alert.alert(
      `匯入 ${count.toLocaleString('en-US')} 個場地？`,
      '新增的場地都是草稿（公開頁看不到），確認後再發佈。匯入時請留在這個畫面、不要關掉 App。',
      [
        { text: '取消', style: 'cancel', onPress: done },
        {
          text: '開始匯入',
          onPress: () => {
            done();
            start.mutate(
              { entityType: 'venues', fileName: importFileName(fileName), source },
              { onSuccess: (started) => onStarted(newImportRun(started.batchId, 'venues', chunkRows(plan.rows, IMPORT_BATCH_ROWS.venues))) },
            );
          },
        },
      ],
      { cancelable: true, onDismiss: done },
    );
  };

  const shareIssues = () => {
    setShareError(null);
    shareCsv('import-issues.csv', importIssuesCsv(plan.issues)).catch(() =>
      setShareError('分享不了。可以截圖這個畫面，照原因修改檔案。'),
    );
  };

  return (
    <View style={styles.box}>
      <ImportPreviewView fileName={fileName} plan={plan} mapPoints={mapPoints} />
      {plan.issues.length > 0 ? (
        <Button label={SHARE_PLAN_ISSUES_LABEL} icon={ExternalLink} variant="outline" onPress={shareIssues} />
      ) : null}
      {shareError ? (
        <AppText variant="body" color="danger" accessibilityRole="alert">
          {shareError}
        </AppText>
      ) : null}

      {count > 0 ? (
        <Card>
          <SectionHeader title="資料來源" subtitle="這次匯入的每個場地都會記這個出處" />
          <ImportSourceFields form={form} onChange={change} errors={errors} showErrors={showErrors} />
        </Card>
      ) : null}
      {showErrors && !validation.ok ? (
        <AppText variant="body" color="danger" accessibilityRole="alert">
          資料來源還有 {Object.keys(errors).length} 個地方要修改（標紅色的欄位）。
        </AppText>
      ) : null}
      {errorInfo?.message ? (
        <Card>
          <View style={styles.box}>
            <AppText variant="body" color="danger" accessibilityRole="alert">
              {errorInfo.message}
            </AppText>
            {errorInfo.signOut ? <ReLoginButton /> : null}
          </View>
        </Card>
      ) : null}
      {count > 0 ? (
        <Button
          label={`開始匯入 ${count.toLocaleString('en-US')} 列`}
          icon={CirclePlus}
          loading={start.isPending}
          disabled={start.isPending}
          onPress={submit}
        />
      ) : null}
      <Button
        label="重新選檔案"
        icon={Inbox}
        variant="outline"
        loading={picking}
        disabled={start.isPending || picking}
        onPress={onPickAgain}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
});
