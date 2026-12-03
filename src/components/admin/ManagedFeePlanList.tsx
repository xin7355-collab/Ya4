/**
 * 場地管理頁的攤位費清單：方案名稱、品項與尺寸、費用摘要、有沒有電水與限制、幾天前確認。
 * 排序與文字在 src/lib/adminFeePlans.ts；已結束的方案排在最後並標「已結束」（不算進上線門檻），
 * 不用降低透明度表示：淡化會讓文字對比不到 4.5:1，改用徽章＋排序。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Badge } from '@/components/common/Badge';
import { Wallet } from '@/components/common/icons';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { managedFeePlanRows } from '@/lib/adminFeePlans';
import type { StallFeePlan } from '@/types/domain';

interface Props {
  plans: readonly StallFeePlan[];
  now: Date;
}

export function ManagedFeePlanList({ plans, now }: Props) {
  const { colors } = useAppTheme();
  if (plans.length === 0) {
    return (
      <AppText variant="body" color="textSecondary">
        還沒有攤位費。
      </AppText>
    );
  }
  return (
    <View style={styles.list}>
      {managedFeePlanRows(plans, now).map((r) => (
        <View key={r.id} style={[styles.item, { borderColor: colors.border }]}>
          <View style={styles.titleRow}>
            <Wallet size={20} color={colors.accentText} />
            <AppText variant="bodyStrong" style={styles.flex}>
              {r.title}
            </AppText>
            {r.badge ? <Badge label={r.badge.label} variant="outline" color={colors.textSecondary} /> : null}
          </View>
          <AppText variant="caption" color="textSecondary">
            {r.meta}
          </AppText>
          <AppText variant="body" tabular>
            {r.fees}
          </AppText>
          <AppText variant="caption" color="textSecondary">
            {r.utilities}
          </AppText>
          {r.restrictions ? (
            <AppText variant="caption" color="textSecondary" numberOfLines={2}>
              限制：{r.restrictions}
            </AppText>
          ) : null}
          <AppText variant="caption" color={r.stale ? 'warningText' : 'textSecondary'}>
            {r.verified}
          </AppText>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: Spacing.md },
  item: { gap: Spacing.xs, paddingBottom: Spacing.md, borderBottomWidth: StyleSheet.hairlineWidth },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  flex: { flex: 1 },
});
