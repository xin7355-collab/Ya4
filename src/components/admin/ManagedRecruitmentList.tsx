/**
 * 場地管理頁的招商清單：實際狀態、報名期間與截止、報名方式摘要、幾天前確認，每一筆都有「更新這筆」與
 * 「刪除（建錯了）」（建到別的場地、重複建立的不該留著，DeleteFactScreen）。
 * 每列的按鈕文字一樣，VoiceOver 名稱後面加上招商狀態分得出來（以畫面上的字開頭，WCAG 2.5.3）。
 * 排序與文字在 src/lib/adminRecruitments.ts。資料庫寫「招商中」但期限已過的，公開頁已經顯示「已截止」；
 * 這裡多一句提醒，讓創辦人改成正確的狀態（已截止或已額滿）。
 * 已截止、已額滿的不用降低透明度表示：淡化會讓文字對比不到 4.5:1，改用徽章＋排序。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { Pencil, Trash2 } from '@/components/common/icons';
import { RECRUITMENT_STATUS } from '@/constants/kinds';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { managedRecruitmentRows } from '@/lib/adminRecruitments';
import type { Recruitment } from '@/types/domain';

interface Props {
  recruitments: readonly Recruitment[];
  now: Date;
  onUpdate: (id: string) => void;
  /** 按「刪除（建錯了）」 */
  onDelete: (id: string) => void;
}

export function ManagedRecruitmentList({ recruitments, now, onUpdate, onDelete }: Props) {
  const { colors } = useAppTheme();
  if (recruitments.length === 0) {
    return (
      <AppText variant="body" color="textSecondary">
        還沒有招商資訊。
      </AppText>
    );
  }
  return (
    <View style={styles.list}>
      {managedRecruitmentRows(recruitments, now).map((r) => {
        const meta = RECRUITMENT_STATUS[r.status];
        return (
          <View key={r.id} style={[styles.item, { borderColor: colors.border }]}>
            <View style={styles.titleRow}>
              <Badge label={meta.label} icon={meta.icon} color={meta.solid} accessibilityLabel={`招商狀態：${meta.label}`} />
            </View>
            {r.autoClosed ? (
              <AppText variant="caption" color="warningText">
                資料寫「招商中」，但報名期限已過，公開頁顯示「已截止」。確定截止或額滿，就按「更新這筆」改狀態。
              </AppText>
            ) : null}
            {r.period ? (
              <AppText variant="body" tabular>
                {r.period}
              </AppText>
            ) : null}
            {r.deadline ? (
              <AppText variant="body" tabular>
                {r.deadline}
              </AppText>
            ) : null}
            {r.meta ? (
              <AppText variant="caption" color="textSecondary">
                {r.meta}
              </AppText>
            ) : null}
            <AppText variant="caption" color={r.stale ? 'warningText' : 'textSecondary'}>
              {r.verified}
            </AppText>
            <Button
              label="更新這筆"
              icon={Pencil}
              variant="outline"
              accessibilityHint="修改這筆招商資訊，或內容不改直接送出重新確認"
              onPress={() => onUpdate(r.id)}
            />
            <Button
              label="刪除（建錯了）"
              icon={Trash2}
              variant="outline"
              accessibilityLabel={`刪除（建錯了）：${meta.label}`}
              accessibilityHint="建到別的場地、重複建立，或根本沒有這一期招商"
              onPress={() => onDelete(r.id)}
            />
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: Spacing.md },
  item: { gap: Spacing.xs, paddingBottom: Spacing.md, borderBottomWidth: StyleSheet.hairlineWidth },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
});
