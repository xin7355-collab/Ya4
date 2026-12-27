/**
 * 離這一區最近的場地：這一區沒有場地、或沒有選的那一類時，接在空狀態下面（APP_SPEC §4.3；規則在 src/lib/nearestVenues.ts）。
 * 30 公里內都沒有（離島）時不留死路，給「在○○縣找攤位」。
 */
import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { VenueCardItem } from '@/components/cards/VenueCardItem';
import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { SectionHeader } from '@/components/common/SectionHeader';
import { ListSkeleton } from '@/components/common/Skeleton';
import { ErrorState } from '@/components/common/StateViews';
import type { DistrictTileType } from '@/constants/kinds';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import type { DistrictInfo } from '@/features/map/adminAreas';
import { useNearestVenues } from '@/features/venues/hooks';
import { NEAREST_SUBTITLE, nearestEmptyText, nearestTitle } from '@/lib/nearestVenues';
import { useFindStore } from '@/store/find';

export function NearestVenues({
  district,
  tile,
  onOpenVenue,
}: {
  district: DistrictInfo;
  tile: DistrictTileType | null;
  onOpenVenue: (id: string) => void;
}) {
  const router = useRouter();
  const setFindFilter = useFindStore((s) => s.setFilter);
  const nearest = useNearestVenues(district.centroid, tile);

  if (nearest.data === undefined) {
    return nearest.isError ? (
      <ErrorState error={nearest.error} onRetry={() => void nearest.refetch()} />
    ) : (
      <ListSkeleton rows={2} />
    );
  }
  if (nearest.data.length === 0) {
    return (
      <View style={[styles.box, styles.center]}>
        <AppText variant="caption" color="textSecondary">
          {nearestEmptyText(tile)}
        </AppText>
        <Button
          label={`在${district.countyName}找攤位`}
          variant="outline"
          onPress={() => {
            setFindFilter('countyCode', district.countyCode);
            router.push('/explore');
          }}
        />
      </View>
    );
  }
  return (
    <View style={styles.box}>
      <SectionHeader title={nearestTitle(tile)} subtitle={NEAREST_SUBTITLE} />
      {nearest.data.map((v) => (
        <VenueCardItem key={v.id} venue={v} onPress={() => onOpenVenue(v.id)} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md, maxWidth: MaxContentWidth, width: '100%', alignSelf: 'center' },
  center: { alignItems: 'center' },
});
