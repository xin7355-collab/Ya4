/**
 * CSV 匯入第 1 步：選要匯入哪一種資料（場地、營業時段、攤位費）、說明、選檔、
 * 「最近的匯入」（繼續、停止或放棄、看結果）。
 * 選檔與讀檔在畫面（ImportScreen）做；這裡只顯示選檔的問題（編碼不對、太大、引號沒成對…）。
 * 選錯類型也沒關係：檔案明顯是另一種時，讀檔後會自動改用那一種（src/lib/importKinds.ts）。
 *
 * 放棄／停止要先確認（cancelConfirmText 說清楚哪些會留著）；對話框還開著時再按不會再跳一個（asking），
 * 連按兩下不會送兩次。放棄不自動重試：網路斷在半路時，錯誤訊息說明再按一次若出現「找不到」或「已經結束了」代表其實成功了。
 */
import * as Clipboard from 'expo-clipboard';
import { useRef, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';

import { ChoiceChips, type ChoiceOption } from '@/components/admin/ChoiceChips';
import { ImportGuideCard } from '@/components/admin/ImportGuideCard';
import { ImportHistoryList } from '@/components/admin/ImportHistoryList';
import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CircleCheck, Clock, Inbox, Store, Wallet } from '@/components/common/icons';
import { ListSkeleton } from '@/components/common/Skeleton';
import { Spacing } from '@/constants/theme';
import { AdminErrorCard, ReLoginButton } from '@/features/admin/AdminErrorCard';
import { useAppTheme } from '@/hooks/useAppTheme';
import { useCancelImport, useImportBatches } from '@/features/admin/useAdminImport';
import { cancelConfirmText, cancelResultText, type ImportBatchSummary, type ImportEntityType } from '@/lib/adminImport';
import { adminErrorInfo } from '@/lib/adminError';
import { IMPORT_KINDS, IMPORT_KIND_ORDER } from '@/lib/importKinds';
import { shareCsv } from '@/services/files/shareCsv';

const KIND_ICONS = { venues: Store, venue_sessions: Clock, stall_fee_plans: Wallet } as const;

const KIND_OPTIONS: readonly ChoiceOption<ImportEntityType>[] = IMPORT_KIND_ORDER.map((t) => ({
  value: t,
  label: IMPORT_KINDS[t].label,
  icon: KIND_ICONS[t],
  hint: IMPORT_KINDS[t].hint,
}));

interface Props {
  /** 要匯入哪一種資料（說明、範本跟著換） */
  type: ImportEntityType;
  onTypeChange: (type: ImportEntityType) => void;
  /** 上一步留下的說明（例如「已放棄…」） */
  notice: string | null;
  /** 選到的檔案有問題 */
  problem: string | null;
  picking: boolean;
  onPick: () => void;
  onResume: (b: ImportBatchSummary) => void;
  onOpenResult: (b: ImportBatchSummary) => void;
}

export function ImportPickStep({ type, onTypeChange, notice, problem, picking, onPick, onResume, onOpenResult }: Props) {
  const { colors } = useAppTheme();
  const kind = IMPORT_KINDS[type];
  const batches = useImportBatches(true);
  const cancel = useCancelImport();
  const [cancelNotice, setCancelNotice] = useState<string | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);
  const asking = useRef(false);
  const cancelError = cancel.error ? adminErrorInfo(cancel.error, 'cancel_import') : null;

  const askCancel = (b: ImportBatchSummary) => {
    if (cancel.isPending || asking.current) return;
    asking.current = true;
    const done = () => {
      asking.current = false;
    };
    Alert.alert(
      b.status === 'applying' ? '停止這次匯入？' : '放棄這次匯入？',
      cancelConfirmText(b),
      [
        { text: '取消', style: 'cancel', onPress: done },
        {
          text: b.status === 'applying' ? '停止' : '放棄',
          style: 'destructive',
          onPress: () => {
            done();
            setCancelNotice(null);
            cancel.mutate(b.id, { onSuccess: (r) => setCancelNotice(cancelResultText(r, b.entityType)) });
          },
        },
      ],
      { cancelable: true, onDismiss: done },
    );
  };

  const shareTemplate = () => {
    setShareError(null);
    shareCsv(kind.templateFileName, kind.templateCsv).catch(() =>
      setShareError('分享不了範本檔。可以改用「拷貝標題列」，貼到試算表的第 1 列。'),
    );
  };

  const changeType = (next: ImportEntityType) => {
    if (next === type) return;
    setShareError(null);
    onTypeChange(next);
  };

  const shownNotice = cancelNotice ?? notice;
  return (
    <View style={styles.box}>
      {shownNotice ? (
        <Card>
          <View style={styles.row}>
            <CircleCheck size={20} color={colors.secondary} />
            <AppText variant="body" style={styles.flex} accessibilityRole="alert">
              {shownNotice}
            </AppText>
          </View>
        </Card>
      ) : null}
      <Card>
        <ChoiceChips label="要匯入哪一種資料" options={KIND_OPTIONS} value={type} onChange={changeType} hint={kind.hint} />
      </Card>
      <ImportGuideCard
        key={type}
        kind={kind}
        onCopyHeader={() => Clipboard.setStringAsync(kind.headerTsv)}
        onShareTemplate={shareTemplate}
      />
      {shareError ? (
        <AppText variant="body" color="danger" accessibilityRole="alert">
          {shareError}
        </AppText>
      ) : null}
      {problem ? (
        <Card>
          <AppText variant="body" color="danger" accessibilityRole="alert">
            {problem}
          </AppText>
        </Card>
      ) : null}
      <Button
        label={problem ? `重新選${kind.label}的 CSV 檔` : `選擇${kind.label}的 CSV 檔`}
        icon={Inbox}
        loading={picking}
        disabled={picking}
        onPress={onPick}
      />

      {cancelError?.message ? (
        <Card>
          <View style={styles.box}>
            <AppText variant="body" color="danger" accessibilityRole="alert">
              {cancelError.message}
            </AppText>
            {cancelError.signOut ? <ReLoginButton /> : null}
          </View>
        </Card>
      ) : null}
      {batches.isPending ? (
        <ListSkeleton rows={2} />
      ) : batches.isError && !batches.data ? (
        <AdminErrorCard error={batches.error} action="load" onRetry={() => void batches.refetch()} />
      ) : (
        <ImportHistoryList
          batches={batches.data ?? []}
          busyId={cancel.isPending ? (cancel.variables ?? null) : null}
          onResume={onResume}
          onCancel={askCancel}
          onOpen={onOpenResult}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  flex: { flex: 1 },
});
