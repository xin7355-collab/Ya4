/**
 * 場地頁最上面的「暫停營業／已歇業」橫幅（APP_SPEC §4.4「狀態處理」）。
 *
 * 為什麼放最上面：暫停、歇業的場地地圖、搜尋、找攤位都不列，會打開它的人是從收藏或舊連結來的；
 * 下面的營業時段、攤位費、招商都是暫停前的資料，不先講清楚，攤販會白跑一趟或先匯款。
 * 圖示＋文字並用（不只靠顏色）；整塊是一個無障礙元素，VoiceOver 一次念完。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { VENUE_AVAILABILITY } from '@/constants/kinds';
import { Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { closureConfirmedLine, type VenueClosureNotice } from '@/lib/venueStatus';

export function VenueClosureBanner({
  notice,
  verifiedAt,
}: {
  notice: VenueClosureNotice;
  /** 場地的確認時間（下架時＝確認暫停／歇業的那一天） */
  verifiedAt: string | null;
}) {
  const { colors } = useAppTheme();
  const Icon = VENUE_AVAILABILITY[notice.status].icon;
  const confirmed = closureConfirmedLine(notice, verifiedAt);
  return (
    <View
      accessible
      accessibilityLabel={`${notice.label}：${notice.body}${confirmed ?? ''}`}
      style={[styles.banner, { backgroundColor: colors.warningBg, borderColor: colors.warningText }]}>
      <View style={styles.titleRow}>
        <Icon size={22} color={colors.warningText} />
        <AppText variant="heading" color="warningText" style={styles.flex}>
          {notice.label}
        </AppText>
      </View>
      <AppText variant="body" color="warningText">
        {notice.body}
      </AppText>
      {confirmed ? (
        <AppText variant="caption" color="warningText" tabular>
          {confirmed}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    borderRadius: Radius.lg,
    borderWidth: 1.5,
    padding: Spacing.lg,
    gap: Spacing.xs,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  flex: { flex: 1 },
});
