/**
 * 自動填好的資料來源（核對過的政府開放資料集，src/constants/openDataSources.ts）：只列出內容與「修改資料來源」，
 * 不攤開整張表單。選檔後少捲一大段，直接按「開始匯入」；按「修改」換回表單（ImportSourceFields，內容保留）。
 * 出處文字＝場地頁會公開的那一句（與伺服器組的相同），讓管理員在匯入前就看到。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { CircleCheck, Pencil } from '@/components/common/icons';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { openDataAttribution, type ImportSourceForm } from '@/lib/adminImport';

interface Props {
  form: ImportSourceForm;
  onEdit: () => void;
}

export function ImportSourceSummary({ form, onEdit }: Props) {
  const { colors } = useAppTheme();
  return (
    <View style={styles.box}>
      <View style={styles.row}>
        <CircleCheck size={20} color={colors.secondary} />
        <AppText variant="bodyStrong" style={styles.flex}>
          政府開放資料，已經自動填好
        </AppText>
      </View>
      <AppText variant="body">出處：{openDataAttribution(form.publisher, form.title)}</AppText>
      <AppText variant="caption" color="textSecondary" selectable>
        {form.url}
      </AppText>
      <Button label="修改資料來源" icon={Pencil} variant="outline" onPress={onEdit} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  flex: { flex: 1 },
});
