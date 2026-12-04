/**
 * 場地管理頁的攤位費清單：方案名稱、品項與尺寸、適用期間、費用摘要、有沒有電水與限制、幾天前確認，
 * 現行與未來的方案有「修改這個方案」（改價或更正）。
 * 每個方案（含已結束、App 改不了的）都有「刪除（建錯了）」：建到別的場地、重複建立的不該留著（DeleteFactScreen）。
 * 每列的按鈕文字一樣，VoiceOver 名稱後面加上方案名稱分得出來（以畫面上的字開頭，WCAG 2.5.3）。
 * 排序與文字在 src/lib/adminFeePlans.ts；已結束的方案排在最後並標「已結束」（不算進上線門檻），
 * 不用降低透明度表示：淡化會讓文字對比不到 4.5:1，改用徽章＋排序。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { Pencil, Trash2, Wallet } from '@/components/common/icons';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { managedFeePlanRows } from '@/lib/adminFeePlans';
import type { StallFeePlan } from '@/types/domain';

interface Props {
  plans: readonly StallFeePlan[];
  now: Date;
  /** 按「修改這個方案」 */
  onEdit: (planId: string) => void;
  /** 按「刪除（建錯了）」 */
  onDelete: (planId: string) => void;
}

export function ManagedFeePlanList({ plans, now, onEdit, onDelete }: Props) {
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
          <AppText variant="caption" color="textSecondary" tabular>
            {r.period}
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
          {r.editable ? (
            <Button
              label="修改這個方案"
              icon={Pencil}
              variant="outline"
              accessibilityHint="價錢或條件改了，或原本填錯了"
              onPress={() => onEdit(r.id)}
            />
          ) : null}
          {r.editNote ? (
            <AppText variant="caption" color="textSecondary">
              {r.editNote}
            </AppText>
          ) : null}
          <Button
            label="刪除（建錯了）"
            icon={Trash2}
            variant="outline"
            accessibilityLabel={`刪除（建錯了）：${r.title}`}
            accessibilityHint="建到別的場地、重複建立，或根本沒有這種攤位"
            onPress={() => onDelete(r.id)}
          />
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
