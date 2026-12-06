/**
 * 場地清單的一列：名稱、行政區、狀態、代碼、三項狀態徽章；位置要確認（估計的位置另外說不能發佈）、合法性未查證另外標出。
 * 整列可點（進場地管理頁），觸控高度 ≥ 44pt；讀螢幕一次唸完整列（名稱、狀態、三項）。
 */
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { ChevronRight } from '@/components/common/icons';
import { revealOnFocus } from '@/components/common/revealOnFocus';
import { CODE_TEXT, MIN_TOUCH, Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { VENUE_STATUS_LABELS, factBadges, type AdminVenueListItem } from '@/lib/adminVenueList';

import { FactBadges } from './FactBadges';

interface Props {
  item: AdminVenueListItem;
  onPress: () => void;
}

export function adminVenueRowNotes(item: AdminVenueListItem): string[] {
  const notes: string[] = [];
  if (item.locationEstimated) notes.push('位置是估計的（確認後才能發佈）');
  else if (item.needsReview) notes.push('位置要確認');
  if (item.legalBasis === 'unknown') notes.push('合法性未查證');
  return notes;
}

export function AdminVenueRow({ item, onPress }: Props) {
  const { colors } = useAppTheme();
  const status = VENUE_STATUS_LABELS[item.status];
  const meta = [item.districtName ?? '未判定行政區', status, `代碼 ${item.shortId}`].join('・');
  const notes = adminVenueRowNotes(item);
  const a11y = [
    item.name,
    meta,
    ...notes,
    ...factBadges({ session: item.session, fee: item.fee, recruitment: item.recruitment }).map((b) => b.a11y),
  ].join('，');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11y}
      accessibilityHint="打開場地管理頁"
      onPress={onPress}
      onFocus={revealOnFocus}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: colors.card, borderColor: colors.border, opacity: pressed ? 0.75 : 1 },
      ]}>
      <View style={styles.texts}>
        <AppText variant="bodyStrong" numberOfLines={2}>
          {item.name}
        </AppText>
        <AppText variant="caption" color="textSecondary" style={CODE_TEXT}>
          {meta}
        </AppText>
        {notes.length > 0 ? (
          <AppText variant="captionStrong" color="warningText">
            {notes.join('・')}
          </AppText>
        ) : null}
        <FactBadges states={item} />
      </View>
      <ChevronRight size={20} color={colors.textSecondary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.md,
    borderRadius: Radius.md,
    borderWidth: 1,
  },
  texts: { flex: 1, gap: Spacing.xs },
});
