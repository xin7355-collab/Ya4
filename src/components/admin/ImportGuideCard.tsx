/**
 * CSV 匯入的說明（選檔之前）：檔案怎麼準備、每一欄怎麼填、拷貝標題列、分享範本檔。
 * 場地、營業時段、攤位費各一份（內容在 src/lib/importKinds.ts）；換類型時畫面用新的 key 重新建立這張卡，
 * 「已拷貝標題列」與展開的欄位說明不會留到另一種資料。
 * 每一欄的說明預設收起來：畫面短一點，常匯入的人不必每次捲過去。
 * 拷貝的標題列用 Tab 分開，貼到 Google 試算表或 Numbers 的第 1 列會自動分成好幾欄。
 */
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { Check, ChevronDown, ClipboardList, ExternalLink, List } from '@/components/common/icons';
import { SectionHeader } from '@/components/common/SectionHeader';
import { Spacing } from '@/constants/theme';
import type { ImportColumn } from '@/lib/importCsvShared';
import type { ImportKind } from '@/lib/importKinds';

interface Props {
  kind: ImportKind;
  /** 拷貝標題列；回傳是否成功 */
  onCopyHeader: () => Promise<boolean>;
  onShareTemplate: () => void;
}

export function ImportGuideCard({ kind, onCopyHeader, onShareTemplate }: Props) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  return (
    <Card>
      <SectionHeader title={`${kind.label}的 CSV 檔怎麼準備`} />
      <View style={styles.box}>
        {kind.rules.map((r) => (
          <AppText key={r} variant="body">
            ・{r}
          </AppText>
        ))}
        <Button
          label={open ? '收起欄位說明' : '看每一欄怎麼填'}
          icon={open ? ChevronDown : List}
          variant="outline"
          onPress={() => setOpen((o) => !o)}
        />
        {open ? (
          <View style={styles.columns}>
            {kind.columns.map((c) => (
              <ColumnHelp key={c.field} column={c} />
            ))}
            {kind.extraColumnsNote && kind.extraColumns.length > 0 ? (
              <AppText variant="body">{kind.extraColumnsNote}</AppText>
            ) : null}
            {kind.extraColumns.map((c) => (
              <ColumnHelp key={c.field} column={c} />
            ))}
          </View>
        ) : null}
        <Button
          label={copied ? '已拷貝標題列' : '拷貝標題列'}
          icon={copied ? Check : ClipboardList}
          variant="outline"
          accessibilityHint="貼到 Google 試算表或 Numbers 的第 1 列，會自動分成好幾欄"
          onPress={() => void onCopyHeader().then(setCopied)}
        />
        <Button
          label="分享範本檔（只有標題列）"
          icon={ExternalLink}
          variant="outline"
          accessibilityHint="存到「檔案」App 或傳給自己，用 Numbers 或 Excel 打開填資料"
          onPress={onShareTemplate}
        />
      </View>
    </Card>
  );
}

/** 一欄怎麼填：欄名（必填標出來）＋說明 */
function ColumnHelp({ column: c }: { column: ImportColumn<string> }) {
  return (
    <View style={styles.column}>
      <AppText variant="bodyStrong">
        {c.label}
        {c.required ? '（必填）' : ''}
      </AppText>
      <AppText variant="caption" color="textSecondary">
        {c.hint}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  columns: { gap: Spacing.sm },
  column: { gap: Spacing.xxs },
});
