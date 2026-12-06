/**
 * 匯入結果：新增幾個（場地是草稿；時段、攤位費是待驗證）、哪些沒有匯入（重複、有問題、停止匯入）與原因。
 * 數字以伺服器的統計為準（admin_get_import_batch），不用手機上的進度加總。
 * 說法跟著伺服器記的資料種類（從「最近的匯入」打開時沒有檔案，也知道是哪一種）；文字在 src/lib/importKinds.ts。
 * 重複的那一筆可以打開那個場地；所有沒匯入的列可以分享成 CSV（列號、名稱、原因），改好再重新匯入。
 * 場地有新增時多一顆「一次發佈草稿」（匯入的場地都是草稿，公開頁看不到，ADR-0014 補充二十二）。
 * 有位置是估計的場地時，最上面說明確認之前不能發佈，附一顆按鈕打開「位置要確認」的清單（ADR-0014 補充二十四）。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CircleCheck, Clock, ExternalLink, Eye, Info, List, MapPinned, RotateCcw } from '@/components/common/icons';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import {
  ESTIMATED_VENUES_LINK_LABEL,
  IMPORT_ERROR_LIMIT,
  importOutcomeSummary,
  missingVenueHint,
  outcomeIssues,
  type ImportOutcome,
} from '@/lib/adminImport';
import { IMPORT_KINDS } from '@/lib/importKinds';

import { ImportIssueList, SHARE_RESULT_ISSUES_LABEL } from './ImportIssueList';

interface Props {
  outcome: ImportOutcome;
  onOpenVenue: (venueId: string) => void;
  onShareIssues: () => void;
  /** 下一步（場地：場地清單的草稿；時段、攤位費：待更新清單） */
  onNext: () => void;
  /** 場地：打開「一次發佈草稿」 */
  onPublishDrafts: () => void;
  onImportAnother: () => void;
  /** 有位置是估計的場地時的說明（estimatedVenueHint；沒有是 null） */
  estimatedHint: string | null;
  /** 打開「位置要確認」的場地清單 */
  onOpenEstimated: () => void;
}

export function ImportResultView({
  outcome,
  onOpenVenue,
  onShareIssues,
  onNext,
  onPublishDrafts,
  onImportAnother,
  estimatedHint,
  onOpenEstimated,
}: Props) {
  const { colors } = useAppTheme();
  const kind = IMPORT_KINDS[outcome.entityType];
  const problems = [...outcome.blockedBefore, ...outcome.failed].sort((a, b) => a.rowNo - b.rowNo);
  const hasIssues = outcomeIssues(outcome).length > 0;
  const venueHint = missingVenueHint(outcome);
  return (
    <View style={styles.box}>
      <Card>
        <View style={styles.row}>
          <CircleCheck size={22} color={colors.secondary} />
          <AppText variant="heading" style={styles.flex}>
            {outcome.pending > 0 ? '匯入還沒做完' : '匯入結束'}
          </AppText>
        </View>
        <AppText variant="body" accessibilityRole="summary">
          {importOutcomeSummary(outcome)}。
        </AppText>
        {venueHint ? (
          <View style={styles.hintRow}>
            <Info size={18} color={colors.warningText} style={styles.hintIcon} />
            <AppText variant="body" color="warningText" style={styles.flex}>
              {venueHint}
            </AppText>
          </View>
        ) : null}
        {estimatedHint ? (
          <View style={styles.hintRow}>
            <Info size={18} color={colors.warningText} style={styles.hintIcon} />
            <AppText variant="body" color="warningText" style={styles.flex}>
              {estimatedHint}
            </AppText>
          </View>
        ) : null}
        {estimatedHint ? (
          <Button
            label={ESTIMATED_VENUES_LINK_LABEL}
            icon={MapPinned}
            variant="outline"
            accessibilityHint="打開場地清單，只列出位置要確認的場地"
            onPress={onOpenEstimated}
          />
        ) : null}
        {outcome.added > 0 ? (
          <AppText variant="caption" color="textSecondary">
            {kind.addedNote}
          </AppText>
        ) : null}
        {outcome.moreErrors > 0 ? (
          <AppText variant="caption" color="textSecondary">
            還有 {outcome.moreErrors} {kind.itemUnit}有問題沒有列出來（一次最多列 {IMPORT_ERROR_LIMIT} {kind.itemUnit}）。
          </AppText>
        ) : null}
      </Card>

      <ImportIssueList
        title={kind.duplicatesTitle(outcome.duplicates.length)}
        subtitle={kind.duplicatesSubtitle}
        issues={outcome.duplicates}
        shareLabel={SHARE_RESULT_ISSUES_LABEL}
        unit={kind.itemUnit}
        onOpenVenue={onOpenVenue}
        openVenueLabel={kind.openVenueLabel}
      />
      <ImportIssueList
        title={kind.problemsTitle(problems.length)}
        subtitle={kind.problemsSubtitle}
        issues={problems}
        shareLabel={SHARE_RESULT_ISSUES_LABEL}
        unit={kind.itemUnit}
      />

      {hasIssues ? (
        <Button label={SHARE_RESULT_ISSUES_LABEL} icon={ExternalLink} variant="outline" onPress={onShareIssues} />
      ) : null}
      <Button label={kind.nextLabel} icon={kind.nextStep === 'draftVenues' ? List : Clock} onPress={onNext} />
      {kind.nextStep === 'draftVenues' && outcome.added > 0 ? (
        <Button
          label="一次發佈草稿"
          icon={Eye}
          variant="outline"
          accessibilityHint="勾選要公開的草稿，一次發佈最多 50 個"
          onPress={onPublishDrafts}
        />
      ) : null}
      <Button label="再匯入一個檔案" icon={RotateCcw} variant="outline" onPress={onImportAnother} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  // 好幾行的說明：圖示對齊第一行（置中會落在段落中間，看起來像是另一段）
  hintRow: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm },
  hintIcon: { marginTop: 3 },
  flex: { flex: 1 },
});
