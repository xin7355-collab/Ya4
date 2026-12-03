/**
 * 匯入結果：新增幾個場地（都是草稿）、哪些列沒有匯入（疑似重複、有問題、停止匯入）與原因。
 * 數字以伺服器的統計為準（admin_get_import_batch），不用手機上的進度加總。
 * 疑似重複的列可以「看現有的場地」；所有沒匯入的列可以分享成 CSV（列號、名稱、原因），改好再重新匯入。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CircleCheck, ExternalLink, List, RotateCcw } from '@/components/common/icons';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { importOutcomeSummary, outcomeIssues, type ImportOutcome } from '@/lib/adminImport';

import { ImportIssueList, SHARE_RESULT_ISSUES_LABEL } from './ImportIssueList';

interface Props {
  outcome: ImportOutcome;
  onOpenVenue: (venueId: string) => void;
  onShareIssues: () => void;
  onVenueList: () => void;
  onImportAnother: () => void;
}

export function ImportResultView({ outcome, onOpenVenue, onShareIssues, onVenueList, onImportAnother }: Props) {
  const { colors } = useAppTheme();
  const problems = [...outcome.blockedBefore, ...outcome.failed].sort((a, b) => a.rowNo - b.rowNo);
  const hasIssues = outcomeIssues(outcome).length > 0;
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
        {outcome.added > 0 ? (
          <AppText variant="caption" color="textSecondary">
            新增的場地都是草稿，公開頁看不到：到「場地清單」篩選「草稿」，確認內容、補上營業時段與攤位費後再發佈。
          </AppText>
        ) : null}
        {outcome.moreErrors > 0 ? (
          <AppText variant="caption" color="textSecondary">
            還有 {outcome.moreErrors} 列有問題沒有列出來（一次最多列 500 列）。
          </AppText>
        ) : null}
      </Card>

      <ImportIssueList
        title={`疑似重複（${outcome.duplicates.length} 列，沒有匯入）`}
        subtitle="是同一個地方就不用匯入；不是的話改名稱（例如加上區名）再重新匯入"
        issues={outcome.duplicates}
        shareLabel={SHARE_RESULT_ISSUES_LABEL}
        onOpenVenue={onOpenVenue}
      />
      <ImportIssueList
        title={`有問題（${problems.length} 列，沒有匯入）`}
        subtitle="照原因改好檔案，只留這幾列重新匯入"
        issues={problems}
        shareLabel={SHARE_RESULT_ISSUES_LABEL}
      />

      {hasIssues ? (
        <Button label={SHARE_RESULT_ISSUES_LABEL} icon={ExternalLink} variant="outline" onPress={onShareIssues} />
      ) : null}
      <Button label="到場地清單看草稿" icon={List} onPress={onVenueList} />
      <Button label="再匯入一個檔案" icon={RotateCcw} variant="outline" onPress={onImportAnother} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  flex: { flex: 1 },
});
