/**
 * 攤位費方案的備註：給攤販看的公開說明（申請資格、金額依攤位不同、可能已經租出去…）。
 * 照原文顯示純文字（不解析、不轉連結），也不截斷：申請條件被切掉，攤販會白跑一趟。
 * 公開場地頁（FeeModule）與管理員表單的預覽（FeePlanPreviewCard）共用，預覽才會跟攤販看到的一樣。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Info } from '@/components/common/icons';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';

interface Props {
  note: string;
  /** 好幾個方案共用一段時寫明「以上 3 個方案都適用」 */
  label?: string;
}

export function FeePlanNote({ note, label = '備註' }: Props) {
  const { colors } = useAppTheme();
  return (
    <View style={styles.row}>
      <Info size={18} color={colors.textSecondary} />
      <AppText variant="body" style={styles.flex}>
        {label}：{note}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.xs },
  flex: { flex: 1 },
});
