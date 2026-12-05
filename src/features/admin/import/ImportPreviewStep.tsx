/**
 * CSV 匯入第 2 步：預覽（摘要、地圖、前 20 項、不會匯入的列）＋資料來源＋「開始匯入」。
 * 場地、營業時段、攤位費共用；不同的說法在 src/lib/importKinds.ts，每批幾列在 IMPORT_BATCH_ROWS。
 *
 * - 資料名稱預設用檔名（去掉 .csv），可以改；檔名是核對過的政府開放資料集（轉檔程式產生的匯入檔）時，
 *   類型、發布機關、網址也自動填好，只顯示摘要與「修改資料來源」（knownImportSource；2026-12-06 創辦人嫌每個檔案都要
 *   打網址，改選別的類型跳過，出處就少了授權標示）
 * - 「開始匯入」先檢查資料來源（與伺服器相同的規則），再跳確認對話框（寫出要匯入幾個什麼、新增後是什麼狀態）；
 *   對話框還開著時再按不會再跳一個（asking），連按兩下不會建出兩個批次
 * - 開始匯入不自動重試：斷線時可能已經建好一個沒有資料的匯入，錯誤訊息說明到「最近的匯入」放棄
 * - 成功後由畫面接著上傳與套用（onStarted）
 */
import { useRef, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';

import { SHARE_PLAN_ISSUES_LABEL } from '@/components/admin/ImportIssueList';
import { ImportPreviewView } from '@/components/admin/ImportPreviewView';
import { ImportSourceFields } from '@/components/admin/ImportSourceFields';
import { ImportSourceSummary } from '@/components/admin/ImportSourceSummary';
import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CirclePlus, ExternalLink, Inbox } from '@/components/common/icons';
import { SectionHeader } from '@/components/common/SectionHeader';
import { Spacing } from '@/constants/theme';
import { ReLoginButton } from '@/features/admin/AdminErrorCard';
import { useStartImport } from '@/features/admin/useAdminImport';
import {
  importFileName,
  importIssuesCsv,
  IMPORT_BATCH_ROWS,
  initialImportSourceForm,
  knownImportSource,
  newImportRun,
  validateImportSource,
  type ImportRowPayload,
  type ImportRun,
  type ImportSourceForm,
} from '@/lib/adminImport';
import { adminErrorInfo } from '@/lib/adminError';
import { chunkRows } from '@/lib/importCsvShared';
import { IMPORT_KINDS, preparedIssues, preparedRows, type PreparedImport } from '@/lib/importKinds';
import { importMapPoints } from '@/lib/importVenueCsv';
import { shareCsv } from '@/services/files/shareCsv';

interface Props {
  fileName: string | null;
  /**
   * 選到的檔案。地圖點與預設的資料名稱只在第一次 render 時算：選了另一個檔案時，
   * 畫面（ImportScreen）要用新的 key 重新建立這個元件，不然會留著上一個檔案的地圖與名稱
   */
  prepared: PreparedImport;
  /** 讀檔時改了類型的說明 */
  notice: string | null;
  /** 正在選檔（「重新選檔案」停用，避免同時開兩個選檔器） */
  picking: boolean;
  onPickAgain: () => void;
  onStarted: (run: ImportRun<ImportRowPayload>) => void;
}

export function ImportPreviewStep({ fileName, prepared, notice, picking, onPickAgain, onStarted }: Props) {
  const start = useStartImport();
  const kind = IMPORT_KINDS[prepared.type];
  const [mapPoints] = useState(() => (prepared.type === 'venues' ? importMapPoints(prepared.plan) : []));
  const [form, setForm] = useState<ImportSourceForm>(() => initialImportSourceForm(fileName));
  const [autoFilled] = useState(() => knownImportSource(fileName) !== null);
  const [editingSource, setEditingSource] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const asking = useRef(false);

  const validation = validateImportSource(form);
  const errors = validation.ok ? {} : validation.errors;
  // 自動填好的內容一定通過檢查（adminImport.test.ts）；萬一沒通過就攤開表單，不讓錯誤藏在摘要後面
  const showSummary = autoFilled && !editingSource && validation.ok;
  const errorInfo = start.error ? adminErrorInfo(start.error, 'start_import') : null;
  const rows = preparedRows(prepared);
  const count = rows.length;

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
    const type = prepared.type;
    Alert.alert(
      kind.confirmTitle(count),
      kind.confirmMessage,
      [
        { text: '取消', style: 'cancel', onPress: done },
        {
          text: '開始匯入',
          onPress: () => {
            done();
            start.mutate(
              { entityType: type, fileName: importFileName(fileName), source },
              {
                onSuccess: (started) =>
                  onStarted(newImportRun(started.batchId, type, chunkRows(rows, IMPORT_BATCH_ROWS[type]))),
              },
            );
          },
        },
      ],
      { cancelable: true, onDismiss: done },
    );
  };

  const issues = preparedIssues(prepared);
  const shareIssues = () => {
    setShareError(null);
    shareCsv('import-issues.csv', importIssuesCsv(issues)).catch(() =>
      setShareError('分享不了。可以截圖這個畫面，照原因修改檔案。'),
    );
  };

  return (
    <View style={styles.box}>
      <ImportPreviewView fileName={fileName} prepared={prepared} mapPoints={mapPoints} notice={notice} />
      {issues.length > 0 ? (
        <Button label={SHARE_PLAN_ISSUES_LABEL} icon={ExternalLink} variant="outline" onPress={shareIssues} />
      ) : null}
      {shareError ? (
        <AppText variant="body" color="danger" accessibilityRole="alert">
          {shareError}
        </AppText>
      ) : null}

      {count > 0 ? (
        <Card>
          <SectionHeader title="資料來源" subtitle={kind.sourceSubtitle} />
          {showSummary ? (
            <ImportSourceSummary form={form} onEdit={() => setEditingSource(true)} />
          ) : (
            <ImportSourceFields form={form} onChange={change} errors={errors} showErrors={showErrors} />
          )}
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
          label={kind.startLabel(count)}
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
