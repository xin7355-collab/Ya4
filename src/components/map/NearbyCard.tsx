/**
 * 首頁「附近」的結果：放在同一張底部資訊卡（原本列在地圖下方，要往下捲才看得到）。
 * 定位中／拒絕權限／不在台灣／錯誤都在卡片裡說明，不中斷地圖操作；點場地 → 場地頁。
 * 座標只在本機用來畫「目前位置」與查詢（查詢前四捨五入到小數 3 位，見 useNearbyVenues）。
 */
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { ChevronRight, MapPin } from '@/components/common/icons';
import { ListSkeleton } from '@/components/common/Skeleton';
import { SESSION_TYPES } from '@/constants/kinds';
import { MIN_TOUCH, Radius, Spacing } from '@/constants/theme';
import type { NearbyStatus } from '@/features/map/useNearby';
import { useAppTheme } from '@/hooks/useAppTheme';
import { formatDistance } from '@/lib/geo';
import type { NearbyVenue } from '@/types/domain';

import { MapBottomCard } from './MapBottomCard';

interface NearbyCardProps {
  status: NearbyStatus;
  message: string | null;
  venues: readonly NearbyVenue[] | undefined;
  loading: boolean;
  error: boolean;
  radiusKm: number;
  onRetry: () => void;
  onOpenVenue: (id: string) => void;
  onClose: () => void;
  onHeightChange?: (h: number) => void;
}

export function NearbyCard({
  status,
  message,
  venues,
  loading,
  error,
  radiusKm,
  onRetry,
  onOpenVenue,
  onClose,
  onHeightChange,
}: NearbyCardProps) {
  const { colors } = useAppTheme();
  return (
    <MapBottomCard
      contentKey="nearby"
      title="附近的場地"
      subtitle={`目前位置 ${radiusKm} 公里內`}
      onClose={onClose}
      onHeightChange={onHeightChange}>
      {message ? (
        <AppText variant="body" accessibilityLiveRegion="polite">
          {message}
        </AppText>
      ) : null}
      {status === 'locating' || loading ? <ListSkeleton rows={2} /> : null}
      {error ? (
        <View style={styles.inline}>
          <AppText variant="body" color="textSecondary" style={styles.flex}>
            附近場地載入失敗，請檢查網路後重試。
          </AppText>
          <Button label="重試" variant="outline" onPress={onRetry} />
        </View>
      ) : null}
      {status === 'ready' && !loading && !error && venues?.length === 0 ? (
        <AppText variant="body">附近 {radiusKm} 公里內還沒有收錄的場地。可以從地圖或縣市清單找找看。</AppText>
      ) : null}
      {venues?.map((v) => {
        const sessions = v.sessionTypes.map((t) => SESSION_TYPES[t].label).join('、');
        return (
          <Pressable
            key={v.id}
            accessibilityRole="button"
            accessibilityLabel={[v.name, `距離約 ${formatDistance(v.distanceM)}`, sessions || null].filter(Boolean).join('，')}
            accessibilityHint="開啟場地頁"
            onPress={() => onOpenVenue(v.id)}
            style={({ pressed }) => [
              styles.row,
              { borderColor: colors.border, backgroundColor: pressed ? colors.surfaceMuted : 'transparent' },
            ]}>
            <MapPin size={20} color={colors.textSecondary} />
            <View style={styles.flex}>
              {/* 場地名不截斷（DESIGN §8） */}
              <AppText variant="bodyStrong">
                {v.name}
              </AppText>
              <AppText variant="caption" color="textSecondary" tabular>
                距離約 {formatDistance(v.distanceM)}
                {sessions ? `・${sessions}` : ''}
              </AppText>
            </View>
            <ChevronRight size={20} color={colors.textSecondary} />
          </Pressable>
        );
      })}
    </MapBottomCard>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, gap: 2 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    minHeight: MIN_TOUCH,
    paddingVertical: Spacing.sm,
    paddingHorizontal: Spacing.sm,
    borderRadius: Radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
