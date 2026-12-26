/**
 * 首頁（地圖）：標題、搜尋、營業時段篩選、地圖／清單切換、全台縣市地圖（縣市彙總標記＋附近）、圖例、縣市清單。
 *
 * - 縣市標記：只標「有符合時段的場地」的縣市；泡泡寫縣市名＋件數，件數 < 10 只寫名稱（counts.ts）。點標記 → 底部摘要卡；
 *   點縣市色塊 → 直接進縣市頁（原本的行為不變）
 * - 「附近」：定位結果放在同一張底部卡（不再列在地圖下方），目前位置畫在地圖上（只在本機）
 * - 清單模式：同一組條件的場地，依縣市／鄉鎮市區分組（HomeVenueList，FlashList）
 * - 區域 chip 移到縣市清單上方（仍會淡化地圖上區域外的縣市），讓 320pt 寬時地圖不被篩選列往下擠
 * - 從標記或摘要卡打開場地頁，統計來源記為 'map'（ADR-0008 既有的值）
 * - 地圖下方是出處標示（CLAUDE.md §8）；件數查不到時說明文字說「未取得」，不說「沒有」（src/lib/homeMap.ts）
 * - 選了時段時多一行「另有 N 個場地還不知道是哪一類，沒有算進來」（src/lib/coverage.ts）
 * - 縣市 chip：有資料的縣市醒目（不是「已選取」）＋件數（≥ 10 才顯示），確定沒有的顯示「建置中」，
 *   件數還沒取得時兩者都不顯示（APP_SPEC §4.1；ADR-0019 全國開放，不再寫死試點縣市）
 */
import { useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Chip } from '@/components/common/Chip';
import { LocateFixed } from '@/components/common/icons';
import { Screen } from '@/components/common/Screen';
import { SectionHeader } from '@/components/common/SectionHeader';
import { CountySummaryCard } from '@/components/map/CountySummaryCard';
import { MapAttribution } from '@/components/map/MapAttribution';
import { MapLegend } from '@/components/map/MapLegend';
import { NearbyCard } from '@/components/map/NearbyCard';
import { TaiwanMap } from '@/components/map/TaiwanMap';
import { taiwanMap } from '@/assets/maps';
import { DISCLAIMER_SHORT } from '@/constants/attribution';
import { SESSION_TYPES } from '@/constants/kinds';
import { REGIONS } from '@/constants/regions';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { COUNTIES, countiesInRegion, getCounty } from '@/features/map/adminAreas';
import { HomeHeader } from '@/features/map/HomeHeader';
import { HomeVenueList } from '@/features/map/HomeVenueList';
import { useCountySessionRows, useCountyTopVenues } from '@/features/map/useMapData';
import { NEARBY_RADIUS_M, useNearby } from '@/features/map/useNearby';
import { useCountyCounts } from '@/features/venues/hooks';
import { useAppTheme } from '@/hooks/useAppTheme';
import { countyAccessibilityLabel, countyDataStatus, displayCount } from '@/lib/counts';
import { cardCoverageNote, countyCoverage, districtCoverage, homeCoverageNote } from '@/lib/coverage';
import { countyChipView, homeMapCaption, sessionCountsKnown } from '@/lib/homeMap';
import { buildCountyMarkers, countyCountsForSession, sumSessionCounts } from '@/lib/mapMarkers';
import { projectToMap } from '@/lib/mapProjection';
import { noteVenueSource } from '@/services/analytics';
import type { FindViewMode } from '@/store/find';
import { useUiStore } from '@/store/ui';
import type { FindVenuesFilters, SessionType } from '@/types/domain';

type Selection = { kind: 'county'; code: string } | { kind: 'nearby' } | null;

export default function HomeScreen() {
  const router = useRouter();
  const { colors } = useAppTheme();
  const { width } = useWindowDimensions();
  const mapWidth = Math.min(width, MaxContentWidth) - Spacing.lg * 2;
  const region = useUiStore((s) => s.region);
  const setRegion = useUiStore((s) => s.setRegion);
  const [mode, setMode] = useState<FindViewMode>('map');
  const [category, setCategory] = useState<SessionType | null>(null);
  const [selection, setSelection] = useState<Selection>(null);
  const [cardHeight, setCardHeight] = useState(0);
  const countyCounts = useCountyCounts();
  const { counts } = countyCounts;
  // 件數還沒取得（第一次載入、離線又沒有快取）時不說哪些縣市「建置中」（ADR-0016）
  const countsKnown = countyCounts.data !== undefined;
  const nearby = useNearby();

  // 分時段件數：篩選時段或打開縣市卡時才查（各區件數 view；與縣市頁共用快取）
  const codesWithData = useMemo(() => Object.keys(counts).filter((c) => counts[c] > 0).sort(), [counts]);
  const sessionRows = useCountySessionRows(codesWithData, category !== null || selection?.kind === 'county');
  const markerCounts = useMemo(
    () => countyCountsForSession(counts, sessionRows.rowsByCounty, category),
    [counts, sessionRows.rowsByCounty, category],
  );
  const markers = useMemo(
    () =>
      buildCountyMarkers(
        COUNTIES.filter((c) => region === null || c.region === region),
        markerCounts,
        { sessionLabel: category ? SESSION_TYPES[category].label : null },
      ),
    [markerCounts, region, category],
  );
  const selectedCounty = selection?.kind === 'county' ? getCounty(selection.code) : null;
  const top = useCountyTopVenues(selectedCounty?.code ?? null, category ? [category] : null);
  const userPoint = nearby.coords ? projectToMap(taiwanMap, nearby.coords.lng, nearby.coords.lat) : null;
  const listFilters: FindVenuesFilters = useMemo(
    () => ({ sessionTypes: category ? [category] : null, includeUnknownLegal: true }),
    [category],
  );

  const closeCard = useCallback(() => {
    setSelection(null);
    setCardHeight(0);
  }, []);
  const openCounty = (code: string, session?: SessionType | null) =>
    router.push({ pathname: '/county/[code]', params: session ? { code, session } : { code } });
  const openVenue = (id: string) => {
    noteVenueSource(id, 'map');
    router.push({ pathname: '/venue/[id]', params: { id } });
  };
  const changeMode = (m: FindViewMode) => {
    closeCard();
    setMode(m);
  };
  const locate = () => {
    setSelection({ kind: 'nearby' });
    void nearby.locate();
  };

  const sessionLabel = category ? SESSION_TYPES[category].label : null;
  const modeCaption = homeMapCaption({
    mode,
    sessionLabel,
    waiting: category !== null && sessionRows.isPending,
    // 先看資料，再看錯誤（ADR-0016）：手上有件數就算已知；沒有件數時不能說「沒有收錄」
    countsKnown: sessionCountsKnown(countyCounts.data !== undefined, category !== null, codesWithData, sessionRows.rowsByCounty),
    markerCount: markers.length,
  });
  // 還不知道是哪一類市場的場地不屬於任何一個時段：選了時段就要說有幾個沒算進來。
  // 地圖只畫選到的區域；清單不看區域，所以算全台
  const coverageCounties =
    mode === 'map' && region !== null ? COUNTIES.filter((c) => c.region === region).map((c) => c.code) : undefined;
  const coverageNote = category ? homeCoverageNote(countyCoverage(countyCounts.data, coverageCounties), mode) : null;
  const header = (
    <HomeHeader
      mode={mode}
      onModeChange={changeMode}
      category={category}
      onCategoryChange={setCategory}
      modeCaption={modeCaption}
      coverageNote={coverageNote}
    />
  );
  const tone = category
    ? { background: SESSION_TYPES[category].solid, foreground: '#FFFFFF' }
    : { background: colors.primary, foreground: colors.onPrimary };

  const selectedRows = selectedCounty ? sessionRows.rowsByCounty[selectedCounty.code] : undefined;
  const card =
    selection?.kind === 'county' && selectedCounty ? (
      <CountySummaryCard
        countyName={selectedCounty.name}
        sessionType={category}
        sessionCounts={selectedRows ? sumSessionCounts(selectedRows) : undefined}
        coverageNote={cardCoverageNote(districtCoverage(selectedRows))}
        venues={top.data}
        venuesLoading={top.isPending}
        // 先看資料，再看錯誤（ADR-0016）：手上有清單時重新整理失敗不另外說，交給網路橫幅
        venuesError={top.isError && top.data === undefined}
        onRetry={() => void top.refetch()}
        onOpenVenue={openVenue}
        onOpenCounty={() => {
          closeCard();
          openCounty(selectedCounty.code, category);
        }}
        onClose={closeCard}
        onHeightChange={setCardHeight}
      />
    ) : selection?.kind === 'nearby' ? (
      <NearbyCard
        status={nearby.status}
        message={nearby.message}
        venues={nearby.query.data}
        loading={nearby.status === 'ready' && nearby.query.isPending}
        error={nearby.query.isError && nearby.query.data === undefined}
        radiusKm={NEARBY_RADIUS_M / 1000}
        onRetry={() => void nearby.query.refetch()}
        onOpenVenue={openVenue}
        onClose={closeCard}
        onHeightChange={setCardHeight}
      />
    ) : null;

  if (mode === 'list') {
    // 清單模式整頁由 HomeVenueList 畫（網路橫幅要用清單的查詢）
    return (
      <HomeVenueList
        filters={listFilters}
        category={category}
        header={header}
        onOpenVenue={openVenue}
        onShowMap={() => changeMode('map')}
      />
    );
  }

  const regionsToList = region ? REGIONS.filter((r) => r.key === region) : REGIONS;

  return (
    <View style={styles.root}>
      <Screen
        edges={['top']}
        contentStyle={cardHeight > 0 ? { paddingBottom: cardHeight + Spacing.lg } : undefined}
        networkQueries={[countyCounts]}>
        {header}

        <View style={styles.mapWrap}>
          <TaiwanMap
            width={mapWidth}
            counts={counts}
            countsKnown={countsKnown}
            region={region}
            onSelectCounty={(code) => openCounty(code)}
            markers={markers}
            selectedMarker={selection?.kind === 'county' ? selection.code : null}
            onSelectMarker={(code) => setSelection({ kind: 'county', code })}
            markerTone={tone}
            userPoint={userPoint}
          />
          <View style={styles.nearbyFab}>
            <Button
              label="附近"
              icon={LocateFixed}
              variant="secondary"
              loading={nearby.status === 'locating'}
              onPress={locate}
              accessibilityHint="使用目前位置尋找 10 公里內的場地，結果顯示在下方資訊卡"
            />
          </View>
        </View>
        <MapAttribution />
        <MapLegend
          markerColor={tone.background}
          countsKnown={countsKnown}
          loading={countyCounts.isPending && countyCounts.failureCount === 0}
        />

        <View style={styles.section}>
          <SectionHeader title="縣市清單" subtitle="依區域分組；小縣市也可以直接點這裡" />
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chips}
            accessibilityLabel="區域篩選">
            <Chip
              label="全部區域"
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
          {regionsToList.map((r) => (
            <View key={r.key} style={styles.regionGroup}>
              <AppText variant="captionStrong" color="textSecondary">
                {r.label}
              </AppText>
              <View style={styles.countyChips}>
                {countiesInRegion(r.key).map((c) => {
                  const status = countyDataStatus(countsKnown ? counts : undefined, c.code);
                  return (
                    <Chip
                      key={c.code}
                      label={c.name}
                      // 件數 < 10 不顯示（避免「3 筆」讓人以為資料很完整）；確定沒有場地的縣市顯示「建置中」；
                      // 有資料的縣市只是醒目，不是篩選的「已選取」（VoiceOver 不唸「已選取」）
                      {...countyChipView(status, displayCount(counts[c.code]))}
                      onPress={() => openCounty(c.code)}
                      accessibilityLabel={countyAccessibilityLabel(c.name, status, counts[c.code])}
                      accessibilityHint={`查看${c.name}的鄉鎮市區`}
                    />
                  );
                })}
              </View>
            </View>
          ))}
        </View>

        <AppText variant="caption" color="textSecondary">
          {DISCLAIMER_SHORT}
        </AppText>
      </Screen>
      {card}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  chips: { gap: Spacing.sm, paddingRight: Spacing.lg },
  mapWrap: { alignItems: 'center' },
  nearbyFab: { position: 'absolute', right: 0, bottom: Spacing.sm },
  section: { gap: Spacing.md },
  regionGroup: { gap: Spacing.xs },
  countyChips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
});
