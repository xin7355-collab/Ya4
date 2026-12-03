/**
 * 攤位費模組：每個方案 → 組成項目表；押金與抽成另列；
 * 方案名稱下方是有沒有電、有沒有水與限制（FeeUtilities；不知道顯示「未提供資料」，不顯示成「無」）；
 * 每營業日估算＋假設說明（月租 ÷ 依營業時段推算的每月營業日）；
 * 租金按檔等無法換算時（保守規則，src/lib/fee.ts describeDailyEstimate），估算區顯示
 * 「無法換算每營業日」與原始租金（例：「租金：按檔 NT$9,000／檔」），不用清潔費等小項湊出估算；
 * 最後固定顯示免責（不可關閉）。金額一律等寬數字（tabular-nums）。
 */
import {
  Info,
} from '@/components/common/icons';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import {
  FEE_COMPONENT_LABEL,
  GOODS_SCOPE_LABEL,
  describeDailyEstimate,
  formatComponentAmount,
  summarizeFeePlan,
} from '@/lib/fee';
import { formatDate } from '@/lib/datetime';
import { formatDateTw } from '@/lib/freshness';
import type { Recurrence, StallFeeComponent, StallFeePlan } from '@/types/domain';

import { CredibilityBadge } from './CredibilityBadge';
import { Disclaimer } from './Disclaimer';
import { FeeUtilities } from './FeeUtilities';

function FeeRow({ c }: { c: StallFeeComponent }) {
  const { colors } = useAppTheme();
  return (
    <View style={[styles.row, { borderBottomColor: colors.border }]}>
      <View style={styles.rowLabel}>
        <AppText variant="body">{FEE_COMPONENT_LABEL[c.component]}</AppText>
        {c.note || c.refundable ? (
          <AppText variant="caption" color="textSecondary">
            {[c.refundable ? '可退還' : null, c.note].filter(Boolean).join('・')}
          </AppText>
        ) : null}
      </View>
      <AppText variant="bodyStrong" color="accentText" tabular style={styles.amount}>
        {formatComponentAmount(c)}
      </AppText>
    </View>
  );
}

function Group({ title, items }: { title: string; items: StallFeeComponent[] }) {
  if (items.length === 0) return null;
  return (
    <View style={styles.group}>
      <AppText variant="captionStrong" color="textSecondary">
        {title}
      </AppText>
      {items.map((c) => (
        <FeeRow key={c.id} c={c} />
      ))}
    </View>
  );
}

export function FeePlanCard({ plan, recurrences }: { plan: StallFeePlan; recurrences: Recurrence[] }) {
  const { colors } = useAppTheme();
  const s = summarizeFeePlan(plan, recurrences);
  const estimate = describeDailyEstimate(s);
  const size =
    plan.stallWidthM && plan.stallDepthM ? `${plan.stallWidthM}×${plan.stallDepthM} 公尺` : null;
  return (
    <View style={[styles.plan, { borderColor: colors.border, backgroundColor: colors.background }]}>
      <AppText variant="heading">{plan.planLabel}</AppText>
      <AppText variant="caption" color="textSecondary">
        {[GOODS_SCOPE_LABEL[plan.goodsScope], size, plan.sizeNote, plan.validFrom ? `${formatDate(plan.validFrom)} 起適用` : null]
          .filter(Boolean)
          .join('・')}
      </AppText>
      <FeeUtilities plan={plan} />

      <Group title="定期費用" items={[...s.rentComponents, ...s.otherComponents]} />
      <Group title="押金／保證金（另列）" items={s.deposits} />
      <Group title="抽成（另列）" items={s.commissions} />
      <Group title="一次性費用" items={s.oneTimeFees} />

      <View style={[styles.estimate, { backgroundColor: colors.warningBg }]}>
        <AppText variant="captionStrong" color="warningText">
          每營業日固定成本估算
        </AppText>
        <AppText variant="heading" color="warningText" tabular>
          {estimate.headline}
        </AppText>
        {estimate.rentLine ? (
          <AppText variant="bodyStrong" color="warningText" tabular>
            {estimate.rentLine}
          </AppText>
        ) : null}
        {s.assumptions.map((a) => (
          <View key={a} style={styles.assumption}>
            <Info size={14} color={colors.warningText} />
            <AppText variant="caption" color="warningText" style={styles.flex}>
              {a}
            </AppText>
          </View>
        ))}
      </View>

      <CredibilityBadge level={plan.verificationLevel} verifiedAt={plan.verifiedAt} factType="stall_fee" />
      <AppText variant="caption" color="textSecondary" tabular>
        來源：{plan.source?.title ?? '未提供'}
        {plan.verifiedAt ? `・確認日期 ${formatDateTw(plan.verifiedAt)}` : ''}
        {plan.observedAt ? `・觀察日期 ${formatDate(plan.observedAt)}` : ''}
      </AppText>
    </View>
  );
}

export function FeeModule({ plans, recurrences }: { plans: StallFeePlan[]; recurrences: Recurrence[] }) {
  return (
    <View style={styles.list}>
      {plans.length === 0 ? (
        <AppText variant="body" color="textSecondary">
          尚無攤位費資料。知道收費方式嗎？歡迎到「投稿」分頁提供。
        </AppText>
      ) : null}
      {plans.map((p) => (
        <FeePlanCard key={p.id} plan={p} recurrences={recurrences} />
      ))}
      <Disclaimer />
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: Spacing.md },
  plan: { borderWidth: 1, borderRadius: Radius.md, padding: Spacing.md, gap: Spacing.sm },
  group: { gap: 2 },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.sm,
    paddingVertical: Spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowLabel: { flex: 1, gap: 2 },
  amount: { textAlign: 'right', flexShrink: 1, maxWidth: '60%' },
  estimate: { borderRadius: Radius.sm, padding: Spacing.md, gap: Spacing.xs },
  assumption: { flexDirection: 'row', gap: Spacing.xs, alignItems: 'flex-start' },
  flex: { flex: 1 },
});
