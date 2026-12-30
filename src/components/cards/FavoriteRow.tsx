/**
 * 收藏清單的一列（APP_SPEC §4.7）：名稱、哪一區，下面寫現在的情形，右上角是移除。
 * 寫什麼由 src/features/favorites/presentation.ts favoriteRowView 決定。
 *
 * 「移除」疊在整列的按鈕上面，不排在旁邊：按鈕裡不能再放按鈕，排在旁邊又會讓下面的字少一截寬度
 * （字放到最大時一行只剩一兩個字，日期從中間斷開）。
 */
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { DemoBadge } from '@/components/common/Badge';
import { ChevronRight, Trash2 } from '@/components/common/icons';
import { CardRecruitmentBadge } from '@/components/venue/CardRecruitmentBadge';
import { VenueAvailabilityBadge } from '@/components/venue/VenueAvailabilityBadge';
import { MIN_TOUCH, Spacing } from '@/constants/theme';
import type { FavoriteRowView } from '@/features/favorites/presentation';
import { useAppTheme } from '@/hooks/useAppTheme';
import type { FavoriteVenue } from '@/store/favorites';

interface FavoriteRowProps {
  favorite: FavoriteVenue;
  view: FavoriteRowView;
  onOpen: () => void;
  onRemove: () => void;
}

export function FavoriteRow({ favorite, view, onOpen, onRemove }: FavoriteRowProps) {
  const { colors } = useAppTheme();
  const { badge, recruitment, note } = view;
  return (
    <View style={[styles.row, { borderBottomColor: colors.border }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={view.accessibilityLabel}
        onPress={onOpen}
        style={({ pressed }) => [styles.open, { backgroundColor: pressed ? colors.surfaceMuted : 'transparent' }]}>
        <View style={styles.header}>
          <View style={styles.titles}>
            <AppText variant="bodyStrong" color={view.dimmed ? 'textSecondary' : 'text'}>
              {favorite.name}
            </AppText>
            <AppText variant="caption" color="textSecondary">
              {view.area}
            </AppText>
          </View>
          <View style={styles.chevron}>
            <ChevronRight size={20} color={colors.textSecondary} />
          </View>
        </View>
        {favorite.isDemo || badge || recruitment ? (
          <View style={styles.badges}>
            {favorite.isDemo ? <DemoBadge /> : null}
            {badge ? <VenueAvailabilityBadge availability={badge} /> : null}
            <CardRecruitmentBadge recruitment={recruitment} />
          </View>
        ) : null}
        {note ? <AppText variant="caption">{note}</AppText> : null}
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`移除收藏：${favorite.name}`}
        onPress={onRemove}
        style={styles.remove}>
        <Trash2 size={20} color={colors.textSecondary} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { borderBottomWidth: StyleSheet.hairlineWidth },
  open: { gap: Spacing.xs, paddingVertical: Spacing.sm, paddingHorizontal: Spacing.xs },
  // 右邊空出「移除」的位置
  header: { flexDirection: 'row', gap: Spacing.sm, paddingRight: MIN_TOUCH },
  titles: { flex: 1, gap: 2 },
  // 和「移除」一樣高：名稱換行或字放大時，兩個圖示還是並排在右上角
  chevron: { height: MIN_TOUCH, justifyContent: 'center' },
  badges: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: Spacing.xs },
  remove: {
    position: 'absolute',
    top: Spacing.sm,
    right: 0,
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
