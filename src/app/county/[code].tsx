/**
 * 縣市頁（APP_SPEC §4.2）：
 * - 試點（臺中市）：鄉鎮市區地圖、時段分類磚（全縣市）、鄉鎮市區清單（有資料的區依場地數排前面，
 *   0 筆的區收合成「其他 N 區尚無資料」，見 CountyDistrictList）
 * - 非試點縣市：淡色地圖＋「{縣市}資料建置中」空狀態（說明＋「看臺中試點」），
 *   畫面上不出現任何「0」；鄉鎮市區清單預設收合
 * - 試點縣市的地圖上有場地標記（DESIGN §地圖頁）：時段分類 chip 與下方分類磚是同一個狀態（同一套「其他」合併語意），
 *   點標記 → 底部摘要卡（營業時間、攤位費估算、招商、合法性、可信度）→「查看詳情」進場地頁（統計來源 'map'）；
 *   靠太近的標記合成群聚，點了放大地圖；放到最大仍分不開時，摘要卡改列這幾個場地
 */
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { SessionTypeTiles } from '@/components/cards/SessionTypeTiles';
import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CirclePlus, Construction, ListFilter, MapPinned } from '@/components/common/icons';
import { ListRow } from '@/components/common/ListRow';
import { Screen } from '@/components/common/Screen';
import { SectionHeader } from '@/components/common/SectionHeader';
import { ListSkeleton } from '@/components/common/Skeleton';
import { EmptyState, ErrorState } from '@/components/common/StateViews';
import { ClusterListCard } from '@/components/map/ClusterListCard';
import { CountyDistrictList } from '@/components/map/CountyDistrictList';
import { CountyMap } from '@/components/map/CountyMap';
import { MapCategoryChips } from '@/components/map/MapCategoryChips';
import { MapMarkerStatus } from '@/components/map/MapMarkerStatus';
import { VenueSummaryCard } from '@/components/map/VenueSummaryCard';
import { DISTRICT_TILE_TYPES, SESSION_TYPES, tileOfSession, type DistrictTileType } from '@/constants/kinds';
import { PILOT_COUNTY_CODE, REGION_LABEL } from '@/constants/regions';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { getCounty, getCountyMap } from '@/features/map/adminAreas';
import { MAX_MAP_MARKERS, useMapVenues } from '@/features/map/useMapData';
import { useDistrictCounts } from '@/features/venues/hooks';
import { useAppTheme } from '@/hooks/useAppTheme';
import { countyTileCounts, districtTileCounts, sessionTypesOfTile } from '@/lib/mapMarkers';
import { noteVenueSource } from '@/services/analytics';
import type { SessionType } from '@/types/domain';

type MapSelection = { kind: 'venue'; id: string } | { kind: 'cluster'; ids: string[] } | null;

function isTile(v: unknown): v is DistrictTileType {
  return typeof v === 'string' && (DISTRICT_TILE_TYPES as readonly string[]).includes(v);
}

const PILOT_NAME = getCounty(PILOT_COUNTY_CODE)?.name ?? '臺中市';

export default function CountyScreen() {
  const { code, session } = useLocalSearchParams<{ code: string; session?: string }>();
  const router = useRouter();
  const { colors } = useAppTheme();
  const { width } = useWindowDimensions();
  const county = getCounty(code);
  const asset = useMemo(() => (code ? getCountyMap(code) : null), [code]);
  const isPilot = code === PILOT_COUNTY_CODE;
  // P1 只有試點縣市有資料：非試點縣市不查件數（也就不會出現「0」）
  const counts = useDistrictCounts(isPilot ? code : undefined);
  const [showDistricts, setShowDistricts] = useState(false);
  const [tile, setTile] = useState<DistrictTileType | null>(
    isTile(session) ? session : session ? tileOfSession(session as SessionType) : null,
  );
  const insets = useSafeAreaInsets();
  const markerTypes = useMemo(() => sessionTypesOfTile(tile), [tile]);
  const mapVenues = useMapVenues(isPilot ? code : undefined, markerTypes);
  const [selection, setSelection] = useState<MapSelection>(null);
  const [cardHeight, setCardHeight] = useState(0);
  const closeCard = useCallback(() => {
    setSelection(null);
    setCardHeight(0);
  }, []);
  /** 分類 chip（地圖上方）與分類磚（下方）共用同一個狀態；換分類時關掉摘要卡（選取的場地可能已不在標記裡） */
  const selectTile = (t: DistrictTileType | null) => {
    closeCard();
    setTile(t);
  };

  const mapWidth = Math.min(width, MaxContentWidth) - Spacing.lg * 2;

  // 「其他」磚用不重複場地數（districtTileCounts）：同一場地有兩種「其他類」時段不重複計算，磚數＝清單筆數
  const countyTiles = useMemo(() => countyTileCounts(counts.data ?? []), [counts.data]);

  const totalByDistrict = useMemo(() => {
    const m: Record<string, number> = {};
    for (const row of counts.data ?? []) {
      m[row.districtCode] = tile ? (districtTileCounts(row)[tile] ?? 0) : row.total;
    }
    return m;
  }, [counts.data, tile]);

  if (!county || !asset) {
    return (
      <Screen>
        <Stack.Screen options={{ title: '找不到縣市' }} />
        <EmptyState
          title="找不到這個縣市"
          message="請回到地圖重新選擇。"
          action={<Button label="回到地圖" variant="outline" onPress={() => router.replace('/')} />}
        />
      </Screen>
    );
  }

  const openDistrict = (districtCode: string) =>
    router.push({ pathname: '/district/[code]', params: { code: districtCode } });
  const openPilot = () => router.replace({ pathname: '/county/[code]', params: { code: PILOT_COUNTY_CODE } });

  const header = (
    <View style={styles.header}>
      <AppText variant="title" accessibilityRole="header">
        {county.name}
      </AppText>
      <AppText variant="caption" color="textSecondary" tabular>
        {REGION_LABEL[county.region]}・{county.districtCount} 個鄉鎮市區{isPilot ? '・試點' : '・資料建置中'}
      </AppText>
    </View>
  );

  if (!isPilot) {
    return (
      <Screen>
        <Stack.Screen options={{ title: county.name }} />
        {header}
        <Card style={styles.emptyCard}>
          <Construction size={40} color={colors.textSecondary} />
          <AppText variant="heading" style={styles.center} accessibilityRole="header">
            {county.name}資料建置中
          </AppText>
          <AppText variant="body" color="textSecondary" style={styles.center}>
            {`目前只有${PILOT_NAME}有資料，歡迎投稿。我們先在${PILOT_NAME}試點，確認每筆市場、夜市、招商資訊都有來源，再逐步開放其他縣市。`}
          </AppText>
          <Button label="看臺中試點" icon={MapPinned} onPress={openPilot} style={styles.fullWidth} />
          <Button
            label="我要投稿"
            icon={CirclePlus}
            variant="outline"
            onPress={() => router.push('/submit')}
            style={styles.fullWidth}
          />
        </Card>

        <CountyMap countyCode={county.code} width={mapWidth} counts={{}} dimmed onSelectDistrict={openDistrict} />

        <View style={styles.section}>
          <Button
            label={showDistricts ? '收合鄉鎮市區' : `列出 ${county.districtCount} 個鄉鎮市區`}
            variant="outline"
            onPress={() => setShowDistricts((v) => !v)}
          />
          {showDistricts
            ? asset.districts.map((d) => (
                <ListRow
                  key={d.code}
                  title={d.name}
                  subtitle="資料建置中"
                  dimmed
                  onPress={() => openDistrict(d.code)}
                  accessibilityLabel={`${d.name}，資料建置中`}
                />
              ))
            : null}
        </View>
      </Screen>
    );
  }

  const hasData = (counts.data?.length ?? 0) > 0;
  // 先看資料，再看錯誤（ADR-0016）：手上有件數（含離線快取）就照常顯示與收合；重新整理失敗時 TanStack Query 的
  // status 會變成 error 但資料還在，用 isSuccess 判斷會讓件數突然消失、清單全部展開。
  // 真的沒有件數（第一次載入就失敗）時清單照樣可點，但不顯示件數、不收合，不把每一區都說成沒有資料
  const countsKnown = counts.data !== undefined;

  const venueById = new Map(mapVenues.venues.map((v) => [v.id, v]));
  const selectedVenue = selection?.kind === 'venue' ? venueById.get(selection.id) : undefined;
  const clusterVenues =
    selection?.kind === 'cluster' ? selection.ids.map((id) => venueById.get(id)).filter((v) => v !== undefined) : [];
  const openVenue = (id: string) => {
    noteVenueSource(id, 'map');
    closeCard();
    router.push({ pathname: '/venue/[id]', params: { id } });
  };
  return (
    <View style={styles.root}>
      <Screen
        contentStyle={cardHeight > 0 ? { paddingBottom: cardHeight + Spacing.lg } : undefined}
        networkQueries={[counts, mapVenues]}>
        <Stack.Screen options={{ title: county.name }} />
        {header}

        <MapCategoryChips
          options={DISTRICT_TILE_TYPES}
          selected={tile}
          onChange={selectTile}
          accessibilityLabel="營業時段篩選"
          hintTemplate="地圖標記與鄉鎮市區清單只顯示有{分類}的場地"
        />

        <CountyMap
          countyCode={county.code}
          width={mapWidth}
          counts={totalByDistrict}
          onSelectDistrict={openDistrict}
          venues={mapVenues.venues}
          tile={tile}
          selectedVenueId={selection?.kind === 'venue' ? selection.id : null}
          onSelectVenue={(id) => setSelection({ kind: 'venue', id })}
          onSelectCluster={(ids) => setSelection({ kind: 'cluster', ids })}
        />
        <MapMarkerStatus
          countyName={county.name}
          tile={tile}
          count={mapVenues.venues.length}
          isPending={mapVenues.isPending}
          // 手上有標記時重新整理失敗不蓋掉狀態文字（網路橫幅會說明）
          isError={mapVenues.isError && mapVenues.data === undefined}
          error={mapVenues.error}
          loadingMore={mapVenues.loadingMore}
          truncated={mapVenues.truncated}
          maxMarkers={MAX_MAP_MARKERS}
          onRetry={() => void mapVenues.refetch()}
        />

        {/* 先看資料，再看錯誤（ADR-0016）：手上有（離線快取的）件數就照常顯示，重新整理失敗交給上方的網路橫幅 */}
        {counts.isError && counts.data === undefined ? (
          <ErrorState error={counts.error} onRetry={() => counts.refetch()} />
        ) : null}

        {hasData ? (
          <View style={styles.section}>
            <SectionHeader title="依營業時段" subtitle="點選分類，下方清單只顯示有該時段的區" />
            <SessionTypeTiles counts={countyTiles} selected={tile} onSelect={selectTile} />
          </View>
        ) : null}

        <View style={styles.section}>
          <SectionHeader
            title="鄉鎮市區"
            subtitle={tile ? `顯示有「${SESSION_TYPES[tile].label}」的場地數` : '數字為已收錄的場地數'}
          />
          {counts.isPending ? (
            <ListSkeleton rows={3} />
          ) : (
            <CountyDistrictList
              districts={asset.districts}
              counts={countsKnown ? totalByDistrict : null}
              tileLabel={tile ? SESSION_TYPES[tile].label : null}
              onOpenDistrict={openDistrict}
            />
          )}
        </View>

        {/* APP_SPEC §4.2「在臺中市找攤位」：P1 找攤位沒有定位時固定臺中市（試點），直接開分頁就是帶入縣市條件 */}
        <Button
          label={`在${county.name}找攤位`}
          icon={ListFilter}
          variant="outline"
          onPress={() => router.push('/explore')}
          accessibilityHint="開啟找攤位，依星期、距離、攤位費篩選"
        />
      </Screen>
      {selectedVenue ? (
        <VenueSummaryCard
          venue={selectedVenue}
          onOpenVenue={() => openVenue(selectedVenue.id)}
          onClose={closeCard}
          bottomInset={insets.bottom}
          onHeightChange={setCardHeight}
        />
      ) : clusterVenues.length > 0 ? (
        <ClusterListCard
          venues={clusterVenues}
          onSelectVenue={(id) => setSelection({ kind: 'venue', id })}
          onClose={closeCard}
          bottomInset={insets.bottom}
          onHeightChange={setCardHeight}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { gap: 2, paddingTop: Spacing.sm },
  section: { gap: Spacing.md },
  emptyCard: { alignItems: 'center', gap: Spacing.md, paddingVertical: Spacing.xl },
  center: { textAlign: 'center' },
  fullWidth: { alignSelf: 'stretch' },
});
