/**
 * 首頁（地圖）：標題、搜尋列、區域 chip、全台縣市地圖、附近、圖例、縣市清單。
 */
import { useRouter } from 'expo-router';
import {
  ListFilter,
  LocateFixed,
  Search,
} from '@/components/common/icons';
import { Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { Chip } from '@/components/common/Chip';
import { Screen } from '@/components/common/Screen';
import { SectionHeader } from '@/components/common/SectionHeader';
import { ListSkeleton } from '@/components/common/Skeleton';
import { MapLegend } from '@/components/map/MapLegend';
import { TaiwanMap } from '@/components/map/TaiwanMap';
import { DISCLAIMER_SHORT } from '@/constants/attribution';
import { PILOT_COUNTY_CODE, REGIONS } from '@/constants/regions';
import { MIN_TOUCH, MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { countiesInRegion } from '@/features/map/adminAreas';
import { useNearby } from '@/features/map/useNearby';
import { useCountyCounts } from '@/features/venues/hooks';
import { useAppTheme } from '@/hooks/useAppTheme';
import { countyAccessibilityLabel, displayCount } from '@/lib/counts';
import { formatDistance } from '@/lib/geo';
import { noteVenueSource } from '@/services/analytics';
import { dataMode } from '@/services/repositories';
import { useUiStore } from '@/store/ui';

export default function HomeScreen() {
  const router = useRouter();
  const { colors } = useAppTheme();
  const { width } = useWindowDimensions();
  const mapWidth = Math.min(width, MaxContentWidth) - Spacing.lg * 2;
  const region = useUiStore((s) => s.region);
  const setRegion = useUiStore((s) => s.setRegion);
  const { counts } = useCountyCounts();
  const nearby = useNearby();

  const openCounty = (code: string) =>
    router.push({ pathname: '/county/[code]', params: { code } });

  const regionsToList = region ? REGIONS.filter((r) => r.key === region) : REGIONS;

  return (
    <Screen edges={['top']}>
      <View style={styles.header}>
        <View style={styles.flex}>
          <AppText variant="display" accessibilityRole="header">
            攤販人生
          </AppText>
          <AppText variant="caption" color="textSecondary">
            Vendor Life Taiwan・找下一個擺攤的好地方
          </AppText>
        </View>
        {dataMode === 'mock' ? <Badge label="示意資料" color={colors.demoBg} textColor={colors.demoText} /> : null}
      </View>

      <Pressable
        accessibilityRole="search"
        accessibilityLabel="搜尋縣市、鄉鎮市區或市場名稱"
        accessibilityHint="開啟搜尋畫面"
        onPress={() => router.push('/search')}
        style={({ pressed }) => [
          styles.search,
          { backgroundColor: colors.card, borderColor: colors.border, opacity: pressed ? 0.8 : 1 },
        ]}>
        <Search size={20} color={colors.textSecondary} />
        <AppText variant="body" color="textSecondary">
          搜尋縣市、鄉鎮、市場名稱
        </AppText>
      </Pressable>

      <Button
        label="找這週可以擺的地方"
        icon={ListFilter}
        variant="outline"
        onPress={() => router.push('/explore')}
        accessibilityHint="開啟找攤位，依星期、距離、攤位費篩選"
      />

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chips}
        accessibilityLabel="區域篩選">
        <Chip
          label="全部"
          selected={region === null}
          onPress={() => setRegion(null)}
          accessibilityHint="地圖與縣市清單顯示全部區域"
        />
        {REGIONS.map((r) => (
          <Chip
            key={r.key}
            label={r.label}
            selected={region === r.key}
            onPress={() => setRegion(r.key)}
            accessibilityHint={`地圖與縣市清單只顯示${r.label}`}
          />
        ))}
      </ScrollView>

      <View style={styles.mapWrap}>
        <TaiwanMap width={mapWidth} counts={counts} region={region} onSelectCounty={openCounty} />
        <View style={styles.nearbyFab}>
          <Button
            label="附近"
            icon={LocateFixed}
            variant="secondary"
            loading={nearby.status === 'locating'}
            onPress={nearby.locate}
            accessibilityHint="使用目前位置尋找 10 公里內的場地"
          />
        </View>
      </View>
      <MapLegend />

      {nearby.status !== 'idle' ? (
        <View style={styles.section}>
          <SectionHeader title="附近的場地" subtitle="目前位置 10 公里內" />
          {nearby.message ? (
            <Card>
              <AppText variant="body">{nearby.message}</AppText>
            </Card>
          ) : null}
          {nearby.status === 'locating' || nearby.query.isLoading ? <ListSkeleton rows={2} /> : null}
          {nearby.status === 'ready' && nearby.query.data?.length === 0 ? (
            <Card>
              <AppText variant="body">附近 10 公里內還沒有收錄的場地。可以從地圖或縣市清單找找看。</AppText>
            </Card>
          ) : null}
          {nearby.query.data?.map((v) => (
            <Card key={v.id}>
              <Pressable
                accessibilityRole="button"
                accessibilityHint="查看場地資訊"
                onPress={() => {
                  noteVenueSource(v.id, 'map');
                  router.push({ pathname: '/venue/[id]', params: { id: v.id } });
                }}
                style={styles.nearbyRow}>
                <View style={styles.flex}>
                  <AppText variant="bodyStrong">{v.name}</AppText>
                  <AppText variant="caption" color="textSecondary" tabular>
                    距離約 {formatDistance(v.distanceM)}
                  </AppText>
                </View>
              </Pressable>
            </Card>
          ))}
        </View>
      ) : null}

      <View style={styles.section}>
        <SectionHeader title="縣市清單" subtitle="依區域分組；小縣市也可以直接點這裡" />
        {regionsToList.map((r) => (
          <View key={r.key} style={styles.regionGroup}>
            <AppText variant="captionStrong" color="textSecondary">
              {r.label}
            </AppText>
            <View style={styles.countyChips}>
              {countiesInRegion(r.key).map((c) => (
                <Chip
                  key={c.code}
                  label={c.name}
                  // 件數 < 10 不顯示（避免「3 筆」讓人以為資料很完整）；非試點縣市一律不顯示
                  count={c.code === PILOT_COUNTY_CODE ? displayCount(counts[c.code]) : null}
                  selected={c.code === PILOT_COUNTY_CODE}
                  onPress={() => openCounty(c.code)}
                  accessibilityLabel={countyAccessibilityLabel(c.name, c.code === PILOT_COUNTY_CODE, counts[c.code])}
                  accessibilityHint={`查看${c.name}的鄉鎮市區`}
                />
              ))}
            </View>
          </View>
        ))}
      </View>

      <AppText variant="caption" color="textSecondary">
        {DISCLAIMER_SHORT}
      </AppText>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, paddingTop: Spacing.sm },
  flex: { flex: 1 },
  search: {
    minHeight: MIN_TOUCH + 4,
    borderRadius: Radius.md,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.md,
  },
  chips: { gap: Spacing.sm, paddingRight: Spacing.lg },
  mapWrap: { alignItems: 'center' },
  nearbyFab: { position: 'absolute', right: 0, bottom: Spacing.sm },
  section: { gap: Spacing.md },
  regionGroup: { gap: Spacing.xs },
  countyChips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  nearbyRow: { flexDirection: 'row', alignItems: 'center', minHeight: MIN_TOUCH },
});
