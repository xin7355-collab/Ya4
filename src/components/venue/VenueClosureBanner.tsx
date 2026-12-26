/**
 * 場地頁最上面的「暫停營業／已歇業」橫幅（APP_SPEC §4.4「狀態處理」）。
 *
 * 為什麼放最上面：暫停、歇業的場地地圖與找攤位都不列，會打開它的人是照名稱搜到、或從收藏與舊連結來的；
 * 下面的營業時段、攤位費、招商都是暫停前的資料，不先講清楚，攤販會白跑一趟或先匯款。
 * 圖示＋文字並用（不只靠顏色）；整塊是一個無障礙元素，VoiceOver 一次念完。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { VENUE_AVAILABILITY } from '@/constants/kinds';
import { Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { closureBasisLine } from '@/lib/venueSources';
import { closureConfirmedLine, type VenueClosureNotice } from '@/lib/venueStatus';
import type { DataSourceRef } from '@/types/domain';

export function VenueClosureBanner({
  notice,
  verifiedAt,
  source,
}: {
  notice: VenueClosureNotice;
  /** 場地的確認時間（下架時＝確認暫停／歇業的那一天）；照報導或官方公告標的歇業沒有 */
  verifiedAt: string | null;
  /** 場地的資料來源：沒有確認時間時寫「依據」 */
  source: DataSourceRef | null;
}) {
  const { colors } = useAppTheme();
  const Icon = VENUE_AVAILABILITY[notice.status].icon;
  // 有人確認過：寫哪天確認的；沒有：寫憑哪一份標的、還沒有人確認
  const lastLine = closureConfirmedLine(notice, verifiedAt) ?? closureBasisLine(source, verifiedAt);
  return (
    <View
      accessible
      accessibilityLabel={`${notice.label}：${notice.body}${lastLine ?? ''}`}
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
      {lastLine ? (
        <AppText variant="caption" color="warningText" tabular>
          {lastLine}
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
