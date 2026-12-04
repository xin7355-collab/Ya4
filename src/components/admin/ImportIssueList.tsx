/**
 * 不會匯入（或沒有匯入）的列：列號、名稱、原因。預覽與匯入結果共用。
 * 一次最多列 30 筆（1,000 列都有問題時畫面才不會太長、手機才不會卡）；全部的列用下面的分享按鈕匯出成 CSV。
 * 提示文字直接引用按鈕名稱（shareLabel），預覽與結果的按鈕字不一樣，寫死一種會叫人去按不存在的按鈕。
 * 疑似重複的列有「看現有的場地」：確認是不是同一個地方（是的話不用匯入；不是的話改名稱後重新匯入）。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CircleAlert, Eye } from '@/components/common/icons';
import { SectionHeader } from '@/components/common/SectionHeader';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import type { ImportIssue } from '@/lib/importCsvShared';

export const ISSUE_LIST_MAX = 30;
/** 預覽（還沒匯入）的分享按鈕 */
export const SHARE_PLAN_ISSUES_LABEL = '分享不會匯入的列（CSV）';
/** 匯入結果的分享按鈕 */
export const SHARE_RESULT_ISSUES_LABEL = '分享沒有匯入的列（CSV）';

export interface IssueItem extends ImportIssue {
  /** 疑似重複：已經有的那個場地 */
  matchVenueId?: string;
}

interface Props {
  title: string;
  subtitle?: string;
  issues: readonly IssueItem[];
  /** 列不完時，提示去按哪個分享按鈕（要和畫面上的按鈕字一樣） */
  shareLabel: string;
  onOpenVenue?: (venueId: string) => void;
}

function IssueRow({ issue, onOpenVenue }: { issue: IssueItem; onOpenVenue?: (venueId: string) => void }) {
  const { colors } = useAppTheme();
  const venueId = issue.matchVenueId;
  return (
    <View style={[styles.item, { borderColor: colors.border }]}>
      <View style={styles.row}>
        <CircleAlert size={18} color={colors.danger} />
        <AppText variant="bodyStrong" style={styles.flex}>
          第 {issue.rowNo} 列{issue.name ? `・${issue.name}` : ''}
        </AppText>
      </View>
      <AppText variant="body" color="textSecondary">
        {issue.message}
      </AppText>
      {venueId && onOpenVenue ? (
        <Button label="看現有的場地" icon={Eye} variant="outline" onPress={() => onOpenVenue(venueId)} />
      ) : null}
    </View>
  );
}

export function ImportIssueList({ title, subtitle, issues, shareLabel, onOpenVenue }: Props) {
  if (issues.length === 0) return null;
  const shown = issues.slice(0, ISSUE_LIST_MAX);
  const more = issues.length - shown.length;
  return (
    <Card>
      <SectionHeader title={title} subtitle={subtitle} />
      <View style={styles.list}>
        {shown.map((i) => (
          <IssueRow key={i.rowNo} issue={i} onOpenVenue={onOpenVenue} />
        ))}
      </View>
      {more > 0 ? (
        <AppText variant="caption" color="textSecondary">
          還有 {more} 列沒有列出來，按下面的「{shareLabel}」可以看全部。
        </AppText>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  list: { gap: Spacing.sm },
  item: { gap: Spacing.xs, paddingTop: Spacing.sm, borderTopWidth: StyleSheet.hairlineWidth },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  flex: { flex: 1 },
});
