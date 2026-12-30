/**
 * 收藏、搜尋結果、「我要賣什麼」的一列：名稱、哪一區，下面寫現在的情形；收藏的右上角多一個移除
 * （APP_SPEC §4.6、§4.7、§4.11）。寫什麼由 src/lib/venueRow.ts venueRowView 決定。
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
import { useAppTheme } from '@/hooks/useAppTheme';
import type { VenueRowView } from '@/lib/venueRow';

interface VenueListRowProps {
  view: VenueRowView;
  onOpen: () => void;
  accessibilityHint?: string;
  /** 有給才有「移除」 */
  onRemove?: () => void;
}

export function VenueListRow({ view, onOpen, accessibilityHint, onRemove }: VenueListRowProps) {
  const { colors } = useAppTheme();
  const { name, area, isDemo, badge, recruitment, note, lines } = view;
  return (
    <View style={[styles.row, { borderBottomColor: colors.border }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={view.accessibilityLabel}
        accessibilityHint={accessibilityHint}
        onPress={onOpen}
        style={({ pressed }) => [styles.open, { backgroundColor: pressed ? colors.surfaceMuted : 'transparent' }]}>
        <View style={[styles.header, onRemove && styles.besideRemove]}>
          <View style={styles.titles}>
            <AppText variant="bodyStrong" color={view.dimmed ? 'textSecondary' : 'text'}>
              {name}
            </AppText>
            {area ? (
              <AppText variant="caption" color="textSecondary">
                {area}
              </AppText>
            ) : null}
          </View>
          <View style={styles.chevron}>
            <ChevronRight size={20} color={colors.textSecondary} />
          </View>
        </View>
        {lines.map((line) => (
          <AppText
            key={line.text}
            variant={line.tone === 'alert' ? 'captionStrong' : 'caption'}
            color={line.tone ? 'text' : 'textSecondary'}
            tabular>
            {line.text}
          </AppText>
        ))}
        {isDemo || badge || recruitment ? (
          <View style={styles.badges}>
            {isDemo ? <DemoBadge /> : null}
            {badge ? <VenueAvailabilityBadge availability={badge} /> : null}
            <CardRecruitmentBadge recruitment={recruitment} />
          </View>
        ) : null}
        {note ? <AppText variant="caption">{note}</AppText> : null}
      </Pressable>
      {onRemove ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`移除收藏：${name}`}
          onPress={onRemove}
          style={styles.remove}>
          <Trash2 size={20} color={colors.textSecondary} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { borderBottomWidth: StyleSheet.hairlineWidth },
  open: { gap: Spacing.xs, paddingVertical: Spacing.sm, paddingHorizontal: Spacing.xs },
  header: { flexDirection: 'row', gap: Spacing.sm },
  // 右邊空出「移除」的位置
  besideRemove: { paddingRight: MIN_TOUCH },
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
