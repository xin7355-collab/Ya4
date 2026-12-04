/**
 * CSV 匯入的說明（選檔之前）：檔案怎麼準備、每一欄怎麼填、拷貝標題列、分享範本檔。
 * 每一欄的說明預設收起來：畫面短一點，常匯入的人不必每次捲過去。
 * 拷貝的標題列用 Tab 分開（VENUE_IMPORT_HEADER_TSV），貼到 Google 試算表或 Numbers 的第 1 列會自動分成好幾欄。
 */
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { Check, ChevronDown, ClipboardList, ExternalLink, List } from '@/components/common/icons';
import { SectionHeader } from '@/components/common/SectionHeader';
import { Spacing } from '@/constants/theme';
import { IMPORT_MAX_ROWS } from '@/lib/importCsvShared';
import { VENUE_IMPORT_COLUMNS } from '@/lib/importVenueCsv';

const RULES = [
  '一列一個場地；第 1 列是欄位名稱（照下面的寫法，政府開放資料常見的寫法也認得）。',
  `存成「CSV UTF-8」；一次最多 ${IMPORT_MAX_ROWS.toLocaleString('en-US')} 列、2 MB。`,
  '座標用經緯度（例：120.684400、24.147700），或 TWD97 二度分帶的 X、Y（公尺，匯入時換算）。澎湖、金門、馬祖的 TWD97 座標還不支援，請改用經緯度。',
  '匯入的場地一律是草稿：在「場地清單」確認、補上營業時段與攤位費後再發佈。',
  '150 公尺內或同一區已經有同名場地的列不會匯入，會列為「疑似重複」。',
];

interface Props {
  /** 拷貝標題列；回傳是否成功 */
  onCopyHeader: () => Promise<boolean>;
  onShareTemplate: () => void;
}

export function ImportGuideCard({ onCopyHeader, onShareTemplate }: Props) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  return (
    <Card>
      <SectionHeader title="CSV 檔怎麼準備" />
      <View style={styles.box}>
        {RULES.map((r) => (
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
            {VENUE_IMPORT_COLUMNS.map((c) => (
              <View key={c.field} style={styles.column}>
                <AppText variant="bodyStrong">
                  {c.label}
                  {c.required ? '（必填）' : ''}
                </AppText>
                <AppText variant="caption" color="textSecondary">
                  {c.hint}
                </AppText>
              </View>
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

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  columns: { gap: Spacing.sm },
  column: { gap: Spacing.xxs },
});
