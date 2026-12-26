/**
 * 攤位費方案的「有沒有電、有沒有水、限制」（SPEC_V1_RECONCILIATION §4.1、DESIGN §4.1）。
 * 一律圖示＋文字，顏色不是唯一線索：有電 Zap、無電 ZapOff、有水 Droplets、無水 DropletOff；
 * 不知道用原圖示＋次要文字色，文字寫「未提供資料」——不能顯示成「無」（沒有電費項目不代表沒電）。
 * 限制是公開的純文字說明，照原文顯示（不解析、不轉連結）。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Ban, DropletOff, Droplets, Zap, ZapOff, type LucideIcon } from '@/components/common/icons';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { planRestrictions, planUtilities, type UtilityKind, type UtilityState } from '@/lib/fee';
import type { StallFeePlan } from '@/types/domain';

const ICON: Readonly<Record<UtilityKind, Readonly<Record<UtilityState, LucideIcon>>>> = {
  power: { yes: Zap, no: ZapOff, unknown: Zap },
  water: { yes: Droplets, no: DropletOff, unknown: Droplets },
};

interface Props {
  plan: Pick<StallFeePlan, 'powerAvailable' | 'waterAvailable' | 'restrictions'>;
}

export function FeeUtilities({ plan }: Props) {
  const { colors } = useAppTheme();
  const items = planUtilities(plan);
  const restrictions = planRestrictions(plan);
  return (
    <View style={styles.box}>
      {/* 兩項合成一句給螢幕閱讀器：「有電，水：未提供資料」 */}
      <View style={styles.row} accessible accessibilityLabel={items.map((u) => u.label).join('，')}>
        {items.map((u) => {
          const Icon = ICON[u.kind][u.state];
          const known = u.state !== 'unknown';
          return (
            <View key={u.kind} style={styles.item}>
              <Icon size={18} color={known ? colors.text : colors.textSecondary} />
              <AppText variant={known ? 'bodyStrong' : 'body'} color={known ? 'text' : 'textSecondary'} style={styles.label}>
                {u.label}
              </AppText>
            </View>
          );
        })}
      </View>
      {restrictions ? (
        <View style={styles.restrict}>
          <Ban size={18} color={colors.warningText} />
          <AppText variant="body" style={styles.flex}>
            限制：{restrictions}
          </AppText>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.xs },
  row: { flexDirection: 'row', flexWrap: 'wrap', columnGap: Spacing.lg, rowGap: Spacing.xs },
  item: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs, maxWidth: '100%' },
  // 字放大到一行放不下時換行，不跑出卡片
  label: { flexShrink: 1 },
  restrict: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.xs },
  flex: { flex: 1 },
});
