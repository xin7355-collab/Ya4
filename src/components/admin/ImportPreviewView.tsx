/**
 * 匯入前的預覽（APP_SPEC §4.10 匯入流程第 3 點：預覽前 20 列＋在地圖上標點）：
 * 整個檔案的摘要、地圖（只有場地）、前 20 項，以及哪些列不會匯入（原因）。只負責顯示；資料來源與「開始匯入」在畫面。
 * 攤位費一項是一個方案，列號寫整個方案（「第 2–4 列」）。
 * 讀檔時改了類型（選了場地卻是攤位費的檔案）：最上面說明改成哪一種，免得以為匯入的是原本選的。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Card } from '@/components/common/Card';
import { CircleAlert, CircleCheck, Info } from '@/components/common/icons';
import { SectionHeader } from '@/components/common/SectionHeader';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { IMPORT_PREVIEW_ROWS, issueRowsText, type ImportPreviewRow } from '@/lib/importCsvShared';
import {
  IMPORT_KINDS,
  preparedIssueLines,
  preparedIssues,
  preparedPreview,
  preparedSummary,
  type PreparedImport,
} from '@/lib/importKinds';
import type { ImportMapPoint } from '@/lib/importVenueCsv';

import { ImportIssueList, SHARE_PLAN_ISSUES_LABEL } from './ImportIssueList';
import { ImportPreviewMap } from './ImportPreviewMap';

interface Props {
  fileName: string | null;
  prepared: PreparedImport;
  /** 場地的預覽地圖（其他種類是空的，不畫地圖） */
  mapPoints: readonly ImportMapPoint[];
  /** 讀檔時改了類型的說明 */
  notice: string | null;
}

function PreviewRow({ row }: { row: ImportPreviewRow & { rowNos?: readonly number[] } }) {
  const { colors } = useAppTheme();
  const Icon = row.ok ? CircleCheck : CircleAlert;
  return (
    <View style={[styles.item, { borderColor: colors.border }]}>
      <View style={styles.row}>
        <Icon size={18} color={row.ok ? colors.secondary : colors.danger} />
        <AppText variant="bodyStrong" style={styles.flex}>
          第 {issueRowsText(row)} 列{row.name ? `・${row.name}` : ''}
        </AppText>
      </View>
      <AppText variant="caption" color={row.ok ? 'textSecondary' : 'danger'}>
        {row.ok ? row.detail : `不會匯入：${row.detail}`}
      </AppText>
    </View>
  );
}

export function ImportPreviewView({ fileName, prepared, mapPoints, notice }: Props) {
  const { colors } = useAppTheme();
  const kind = IMPORT_KINDS[prepared.type];
  const summary = preparedSummary(prepared, mapPoints.length);
  const preview = preparedPreview(prepared);
  const issues = preparedIssues(prepared);
  return (
    <View style={styles.box}>
      <Card>
        <SectionHeader title={fileName ?? '選到的檔案'} subtitle={`匯入${kind.label}`} />
        {notice ? (
          <View style={styles.row}>
            <Info size={18} color={colors.warningText} />
            <AppText variant="bodyStrong" color="warningText" style={styles.flex} accessibilityRole="alert">
              {notice}
            </AppText>
          </View>
        ) : null}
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
        <SectionHeader title={kind.previewTitle(Math.min(IMPORT_PREVIEW_ROWS, preview.length))} subtitle={kind.previewSubtitle} />
        <View style={styles.list}>
          {preview.map((r) => (
            <PreviewRow key={r.rowNo} row={r} />
          ))}
        </View>
      </Card>

      <ImportIssueList
        title={`不會匯入的列（${preparedIssueLines(prepared)} 列）`}
        subtitle={kind.issuesSubtitle}
        issues={issues}
        shareLabel={SHARE_PLAN_ISSUES_LABEL}
        unit={kind.itemUnit}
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
