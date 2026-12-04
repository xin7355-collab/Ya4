/**
 * 匯入前的預覽（APP_SPEC §4.10 匯入流程第 3 點：預覽前 20 列＋在地圖上標點）：
 * 整個檔案的摘要、地圖、前 20 列，以及哪些列不會匯入（原因）。只負責顯示；資料來源與「開始匯入」在畫面。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Card } from '@/components/common/Card';
import { CircleAlert, CircleCheck, Info } from '@/components/common/icons';
import { SectionHeader } from '@/components/common/SectionHeader';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { IMPORT_PREVIEW_ROWS } from '@/lib/importCsvShared';
import {
  venuePlanSummary,
  type ImportMapPoint,
  type VenueImportPlan,
  type VenuePreviewRow,
} from '@/lib/importVenueCsv';

import { ImportIssueList, SHARE_PLAN_ISSUES_LABEL } from './ImportIssueList';
import { ImportPreviewMap } from './ImportPreviewMap';

interface Props {
  fileName: string | null;
  plan: VenueImportPlan;
  mapPoints: readonly ImportMapPoint[];
}

function PreviewRow({ row }: { row: VenuePreviewRow }) {
  const { colors } = useAppTheme();
  const Icon = row.ok ? CircleCheck : CircleAlert;
  return (
    <View style={[styles.item, { borderColor: colors.border }]}>
      <View style={styles.row}>
        <Icon size={18} color={row.ok ? colors.secondary : colors.danger} />
        <AppText variant="bodyStrong" style={styles.flex}>
          第 {row.rowNo} 列{row.name ? `・${row.name}` : ''}
        </AppText>
      </View>
      <AppText variant="caption" color={row.ok ? 'textSecondary' : 'danger'}>
        {row.ok ? row.detail : `不會匯入：${row.detail}`}
      </AppText>
    </View>
  );
}

export function ImportPreviewView({ fileName, plan, mapPoints }: Props) {
  const { colors } = useAppTheme();
  const summary = venuePlanSummary(plan, mapPoints.length);
  return (
    <View style={styles.box}>
      <Card>
        <SectionHeader title={fileName ?? '選到的檔案'} />
        <AppText variant="heading" accessibilityRole="summary">
          {summary.headline}
        </AppText>
        {summary.notes.map((n) => (
          <View key={n} style={styles.row}>
            <Info size={18} color={colors.warningText} />
            <AppText variant="body" color="warningText" style={styles.flex}>
              {n}
            </AppText>
          </View>
        ))}
      </Card>

      {mapPoints.length > 0 ? (
        <Card>
          <SectionHeader title="地圖上的位置" subtitle="點標記看名稱；位置不對就先改檔案，不要匯入" />
          <ImportPreviewMap points={mapPoints} height={260} />
        </Card>
      ) : null}

      <Card>
        <SectionHeader
          title={`前 ${Math.min(IMPORT_PREVIEW_ROWS, plan.preview.length)} 列`}
          subtitle="照檔案裡的列號（第 1 列是欄位名稱）"
        />
        <View style={styles.list}>
          {plan.preview.map((r) => (
            <PreviewRow key={r.rowNo} row={r} />
          ))}
        </View>
      </Card>

      <ImportIssueList
        title={`不會匯入的列（${plan.issues.length} 列）`}
        subtitle="改好檔案再重新選，或先匯入其他列，這幾列之後再補"
        issues={plan.issues}
        shareLabel={SHARE_PLAN_ISSUES_LABEL}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  list: { gap: Spacing.sm },
  item: { gap: Spacing.xs, paddingTop: Spacing.sm, borderTopWidth: StyleSheet.hairlineWidth },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  flex: { flex: 1 },
});
