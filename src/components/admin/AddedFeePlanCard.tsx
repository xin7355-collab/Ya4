/**
 * 新增或修改攤位費成功：顯示伺服器實際存下來的內容（去掉空白後的名稱、整理過的金額、有沒有電水），不是表單上打的字。
 * 金額與有電／水的寫法跟公開場地頁一樣（固定金額不會變成「起」、不知道顯示「未提供資料」）。
 * 修改時另外說明原本的方案怎麼了、新內容的適用期間（outcome，src/lib/feeReplace.ts 的 replaceOutcomeLines）。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CircleCheck, CirclePlus } from '@/components/common/icons';
import { FeeComponentRow } from '@/components/venue/FeeComponentRow';
import { FeeUtilities } from '@/components/venue/FeeUtilities';
import { CREDIBILITY } from '@/constants/kinds';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { formatDate } from '@/lib/datetime';
import { GOODS_SCOPE_LABEL } from '@/lib/fee';
import type { AddedFeePlan } from '@/lib/feeInput';
import type { ReplacedFeePlan } from '@/lib/feeReplace';
import { credibilityLabel } from '@/lib/freshness';

interface Props {
  plan: AddedFeePlan | ReplacedFeePlan;
  venueName: string;
  /** 預設「已新增「方案名稱」攤位費」 */
  title?: string;
  /** 修改：原本的方案怎麼了、新內容的適用期間（有給就不在品項那一行重複寫期間） */
  outcome?: readonly string[];
  /** 「再新增一個方案」；修改完不提供 */
  onAddAnother?: () => void;
  onBackToVenue: () => void;
}

export function AddedFeePlanCard({ plan, venueName, title, outcome, onAddAnother, onBackToVenue }: Props) {
  const { colors } = useAppTheme();
  // 剛確認過＝fresh：官方公告 → 官方確認；電話、現場 → 近期確認（與場地頁的徽章同一套規則）
  const level = CREDIBILITY[credibilityLabel(plan.verificationLevel, 'fresh')].label;
  const size = plan.stallWidthM && plan.stallDepthM ? `${plan.stallWidthM}×${plan.stallDepthM} 公尺` : null;
  const meta = [GOODS_SCOPE_LABEL[plan.goodsScope], size, plan.sizeNote, outcome ? null : `${formatDate(plan.validFrom)} 起適用`]
    .filter(Boolean)
    .join('・');
  return (
    <View style={styles.box}>
      <Card>
        <View style={styles.box} accessibilityLiveRegion="polite">
          <View style={styles.row}>
            <CircleCheck size={24} color={colors.primary} />
            <AppText variant="heading" style={styles.flex} accessibilityRole="header">
              {title ?? `已新增「${plan.planLabel}」攤位費`}
            </AppText>
          </View>
          <AppText variant="body">{venueName}</AppText>
          {outcome?.map((line) => (
            <AppText key={line} variant="body" tabular>
              {line}
            </AppText>
          ))}
          <AppText variant="caption" color="textSecondary" tabular>
            {meta}
          </AppText>
          <FeeUtilities plan={plan} />
          <View>
            {plan.components.map((c) => (
              <FeeComponentRow key={c.id} component={c} />
            ))}
          </View>
          {plan.note ? (
            <AppText variant="body" color="textSecondary">
              備註：{plan.note}
            </AppText>
          ) : null}
          <AppText variant="caption" color="textSecondary">
            可信度：{level}・確認時間是現在
          </AppText>
        </View>
      </Card>
      {onAddAnother ? <Button label="再新增一個方案" icon={CirclePlus} onPress={onAddAnother} /> : null}
      <Button label="回到場地" variant={onAddAnother ? 'outline' : 'primary'} onPress={onBackToVenue} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  flex: { flex: 1 },
});
