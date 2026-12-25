/**
 * 攤位費的一個收費項目：左邊項目名稱、右邊金額，下面整行寬寫「可退還」與項目備註。
 * 場地頁的攤位費方案（FeeModule）、新增與修改成功的畫面（AddedFeePlanCard）共用。
 * - 備註不和金額並排：並排時備註只分到一半不到的寬度，正式資料的「15 個空攤位：96 號 1,252 元、7 個 1,258 元…」
 *   會折成窄窄的六、七行（2026-12-25 用正式資料走查時發現；示意資料的備註都很短，看不出來）。
 * - 名稱與金額一行放不下時，金額整段換到下一行靠右，不從中間斷開（「NT$2,200–3,400（一」「次）」）。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { FEE_COMPONENT_LABEL, formatComponentAmount } from '@/lib/fee';
import type { StallFeeComponent } from '@/types/domain';

export function FeeComponentRow({ component: c }: { component: StallFeeComponent }) {
  const { colors } = useAppTheme();
  const note = [c.refundable ? '可退還' : null, c.note].filter(Boolean).join('・');
  return (
    <View style={[styles.row, { borderBottomColor: colors.border }]}>
      <View style={styles.main}>
        <AppText variant="body">{FEE_COMPONENT_LABEL[c.component]}</AppText>
        <AppText variant="bodyStrong" color="accentText" tabular style={styles.amount}>
          {formatComponentAmount(c)}
        </AppText>
      </View>
      {note ? (
        <AppText variant="caption" color="textSecondary">
          {note}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { gap: Spacing.xxs, paddingVertical: Spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  main: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: Spacing.sm },
  // 左外距 auto：和名稱同一行、自己換到下一行時都靠右
  amount: { marginLeft: 'auto', textAlign: 'right', flexShrink: 1 },
});
