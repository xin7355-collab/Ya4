/**
 * 找攤位（APP_SPEC §4.5；檔名沿用 explore）：攤販的主力工具。
 * 回答「哪天、多遠、多少錢、有沒有在招商」（有場地登記可擺類別時，再加上「能不能擺我的品項」）。
 *
 * - 資料：findVenues(filters) ← DB find_venues（query key 'find-venues'＋正規化條件）
 * - 每頁 20 筆，捲到底（或按「載入更多」）載下一頁；只顯示「已顯示 N 筆」，不顯示總數
 * - 清單／地圖共用同一份結果，切換不重新查詢
 * - 篩選狀態在 Zustand（不持久化）：切換分頁保留，重開 App 重設
 * - 縣市條件（預設全台，ADR-0019）；縣市頁的「在○○找攤位」會帶入
 * - 換了條件清單就回到最上面（「只看招商中」最前面的是快截止的）
 * - 合法性未查證的場地也列出，卡片上有灰色徽章；只想看查到依據的打開「只看合法性已查證」（ADR-0021 補充八）
 * - 設了星期、時段、攤位費上限、可擺類別：清單上方說這個範圍有幾個場地沒有那種資料、不會出現（src/lib/coverage.ts）。
 *   「可擺類別」要有場地登記了才列出來：正式資料一筆都沒有，選哪一類都是 0 筆
 * - 匿名使用統計（ADR-0008）：新的篩選組合第一頁結果回來時記 find_filter_applied（只記 chip 的選擇與筆數，
 *   不記位置）；翻頁、背景重新整理不記
 * - 網路（ADR-0016）：這頁沒有用 Screen，網路橫幅自己放在最上面；手上有結果就照常顯示，重新整理失敗交給橫幅
 * - 示意資料模式：最上面放示意資料橫幅（同 Screen）。清單的示意說明只在正式資料裡混到示意場地時才出現（示意模式由橫幅說過一次）
 * - 標題右邊「我要賣什麼」（ADR-0020）：查各場地的攤位清冊上有沒有人賣某樣東西。放標題列而不是清單頂端：地圖模式也看得到
 */
import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { useRouter } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { VenueCardItem } from '@/components/cards/VenueCardItem';
import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { ClipboardList, ListFilter } from '@/components/common/icons';
import { DemoModeBanner } from '@/components/common/DemoModeBanner';
import { NetworkBanner } from '@/components/common/NetworkBanner';
import { ListSkeleton } from '@/components/common/Skeleton';
import { EmptyState, ErrorState } from '@/components/common/StateViews';
import { FindFilterBar } from '@/components/find/FindFilterBar';
import { VenueMap } from '@/components/map/VenueMap';
import { DEMO_NOTICE } from '@/constants/attribution';
import { KEEP_SCROLL_OFFSET } from '@/constants/list';
import { TAIWAN_CENTER } from '@/constants/regions';
import { MIN_TOUCH, MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { findCoverageNotes, findNotes, findScopeLabel, findSortLabel, toFindFilters } from '@/features/find/filters';
import { useFindLocation } from '@/features/find/useFindLocation';
import { COUNTIES, getCounty } from '@/features/map/adminAreas';
import { useCountyCounts, useFindVenues } from '@/features/venues/hooks';
import { useAppTheme } from '@/hooks/useAppTheme';
import { useClock } from '@/hooks/useClock';
import { useIsOnline } from '@/hooks/useIsOnline';
import { useScrollTopOnChange } from '@/hooks/useScrollTopOnChange';
import { countyDataStatus, countyStatusText } from '@/lib/counts';
import { countyCoverage } from '@/lib/coverage';
import { OFFLINE_EMPTY_TITLE, isOfflineError } from '@/lib/networkBanner';
import { noteVenueSource } from '@/services/analytics';
import { useTrackFindFilterApplied } from '@/services/analytics/hooks';
import { dataMode } from '@/services/repositories';
import { useFindStore } from '@/store/find';
import type { FoundVenue } from '@/types/domain';

export default function FindScreen() {
  const router = useRouter();
  const { colors } = useAppTheme();
  const filters = useFindStore((s) => s.filters);
  const setFilter = useFindStore((s) => s.setFilter);
  const clearAll = useFindStore((s) => s.clearAll);
  const relax = useFindStore((s) => s.relax);
  const viewMode = useFindStore((s) => s.viewMode);
  const setViewMode = useFindStore((s) => s.setViewMode);
  const location = useFindLocation();
  const [mapHeight, setMapHeight] = useState(0);

  // 「今天」是星期幾：換日或 App 隔天回到前景時重算（共用時鐘），篩選列的「今天（週X）」用同一個
  const now = useClock('day');
  const query = useMemo(() => toFindFilters(filters, { coords: location.coords, now }), [filters, location.coords, now]);
  const result = useFindVenues(query);
  const venues = result.venues;
  const listRef = useRef<FlashListRef<FoundVenue>>(null);
  useScrollTopOnChange(listRef, JSON.stringify(result.filters));
  // 上一組條件的暫時資料（keepPreviousData）不算這一組的結果
  useTrackFindFilterApplied(filters, result.isPlaceholderData ? undefined : result.data?.pages[0]);
  const online = useIsOnline();
  const scopeCounty = getCounty(result.filters.countyCode);
  const scope = findScopeLabel(result.filters, scopeCounty?.name ?? null);
  // 「縣市」選單：每個縣市後面小字說有沒有資料（首頁同一個快取；件數還沒取得就不說）
  const countyCounts = useCountyCounts();
  const countyOptions = useMemo(
    () =>
      COUNTIES.map((c) => ({
        value: c.code,
        label: c.name,
        hint:
          countyStatusText(
            countyDataStatus(countyCounts.data !== undefined ? countyCounts.counts : undefined, c.code),
            countyCounts.counts[c.code],
          ) ?? undefined,
      })),
    [countyCounts.data, countyCounts.counts],
  );
  const { countyCode, radiusKm } = result.filters;
  const coverageNotes = findCoverageNotes(filters, {
    name: scopeCounty?.name ?? '全台',
    coverage: radiusKm ? null : countyCoverage(countyCounts.data, countyCode ? [countyCode] : undefined),
  });
  // 還不知道有沒有場地登記類別時先不列這個條件；已經選了類別就要看得到，才拿得掉
  const showGoods = (countyCoverage(countyCounts.data)?.goods ?? 0) > 0 || filters.goods.length > 0;
  // 先看資料，再看錯誤：手上有（上一次讀到的）結果就照常說幾筆，重新整理失敗由網路橫幅說明
  const hasResult = result.data !== undefined;
  const statusText = hasResult
    ? `${scope}・${findSortLabel(result.filters)}・已顯示 ${venues.length} 筆${result.hasNextPage ? '（還有更多）' : ''}`
    : result.isError
      ? isOfflineError(result.error, online)
        ? OFFLINE_EMPTY_TITLE
        : '查詢失敗，請稍後再試'
      : '搜尋中…';

  const openVenue = (id: string) => {
    noteVenueSource(id, 'find');
    router.push({ pathname: '/venue/[id]', params: { id } });
  };

  const header = (
    <View style={styles.listHeader}>
      <AppText variant="caption" color="textSecondary" tabular accessibilityLiveRegion="polite">
        {statusText}
      </AppText>
      {coverageNotes.map((n) => (
        <AppText key={n} variant="caption" color="textSecondary" tabular>
          {n}
        </AppText>
      ))}
      {dataMode !== 'mock' && venues.some((v) => v.isDemo) ? (
        <View style={[styles.notice, { backgroundColor: colors.warningBg }]}>
          <AppText variant="caption" color="warningText">
            {DEMO_NOTICE}
          </AppText>
        </View>
      ) : null}
      {result.isFetching && !result.isPending && !result.isFetchingNextPage ? (
        <AppText variant="caption" color="textSecondary">
          更新中…
        </AppText>
      ) : null}
    </View>
  );

  const footer = (
    <View style={styles.footer}>
      {result.isFetchingNextPage ? <ActivityIndicator color={colors.tint} accessibilityLabel="載入中" /> : null}
      {result.hasNextPage && !result.isFetchingNextPage ? (
        <Button label="載入更多" variant="outline" onPress={() => result.fetchNextPage()} />
      ) : null}
      {venues.length > 0
        ? findNotes(filters).map((n) => (
            <AppText key={n} variant="caption" color="textSecondary">
              ・{n}
            </AppText>
          ))
        : null}
    </View>
  );

  const empty = hasResult ? (
    <EmptyState
      icon={ListFilter}
      title="沒有符合條件的場地"
      message="放寬一個條件再找找看。有些縣市的資料還在建置中。"
      action={<Button label="放寬條件" onPress={relax} />}
    />
  ) : result.isError ? (
    <ErrorState error={result.error} onRetry={() => result.refetch()} />
  ) : (
    <ListSkeleton rows={4} />
  );

  // 地圖一開始框住所有結果；沒有結果時才用這個中心：目前位置 → 選的縣市 → 台灣中間
  const mapCenter =
    location.coords ?? (scopeCounty ? { lng: scopeCounty.centroid[0], lat: scopeCounty.centroid[1] } : TAIWAN_CENTER);

  return (
    <SafeAreaView edges={['top']} style={[styles.root, { backgroundColor: colors.background }]}>
      <DemoModeBanner />
      <NetworkBanner queries={[result]} />
      <View style={styles.titleRow}>
        <View style={styles.titleText}>
          <AppText variant="display" accessibilityRole="header">
            找攤位
          </AppText>
          <AppText variant="caption" color="textSecondary">
            依縣市、星期、攤位費與招商狀態篩選
          </AppText>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityHint="輸入要賣的東西，查各場地的攤位清冊上有沒有人賣"
          onPress={() => router.push('/stall-items')}
          style={({ pressed }) => [
            styles.sellButton,
            { backgroundColor: colors.card, borderColor: colors.border, opacity: pressed ? 0.75 : 1 },
          ]}>
          <ClipboardList size={18} color={colors.text} />
          <AppText variant="captionStrong" style={styles.sellLabel}>
            我要賣什麼
          </AppText>
        </Pressable>
      </View>

      <View style={styles.flex}>
        {viewMode === 'list' ? (
          <FlashList<FoundVenue>
            ref={listRef}
            data={venues}
            maintainVisibleContentPosition={KEEP_SCROLL_OFFSET}
            keyExtractor={(v) => v.id}
            renderItem={({ item }) => (
              <View style={styles.item}>
                <VenueCardItem venue={item} onPress={() => openVenue(item.id)} />
              </View>
            )}
            ListHeaderComponent={header}
            ListFooterComponent={footer}
            ListEmptyComponent={empty}
            onEndReached={() => {
              // 失敗時不自動再載（離線時立刻失敗、頁尾變化又觸發 onEndReached，會一直重送）；「載入更多」可手動再試
              if (result.hasNextPage && !result.isFetchingNextPage && !result.isError) void result.fetchNextPage();
            }}
            onEndReachedThreshold={0.5}
            contentContainerStyle={styles.listContent}
          />
        ) : Platform.OS === 'web' ? (
          <ScrollView contentContainerStyle={styles.mapScroll}>
            <VenueMap venues={venues} center={mapCenter} height={360} onSelectVenue={openVenue} />
          </ScrollView>
        ) : (
          <View style={styles.mapBox} onLayout={(e) => setMapHeight(e.nativeEvent.layout.height)}>
            {mapHeight > 0 ? (
              <VenueMap venues={venues} center={mapCenter} height={mapHeight} onSelectVenue={openVenue} />
            ) : null}
          </View>
        )}
      </View>

      <FindFilterBar
        filters={filters}
        setFilter={setFilter}
        clearAll={clearAll}
        location={location}
        viewMode={viewMode}
        onViewMode={setViewMode}
        // 清單模式的狀態文字和說明已在清單頂端；地圖模式才放在操作列
        statusText={viewMode === 'map' ? statusText : null}
        notes={viewMode === 'map' ? coverageNotes : []}
        showGoods={showGoods}
        now={now}
        countyOptions={countyOptions}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  flex: { flex: 1 },
  // 字放大（輔助字級）時「我要賣什麼」換到標題下一行，不擠扁標題（不設字級上限：DESIGN §3.1）
  titleRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.sm,
    paddingBottom: Spacing.sm,
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
  },
  titleText: { flexGrow: 1, flexShrink: 1, flexBasis: 150 },
  sellButton: {
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs + 2,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.pill,
    borderWidth: 1,
  },
  // 最大字級在 320pt 寬時按鈕放不下一行：字換行，不撐出畫面
  sellLabel: { flexShrink: 1 },
  listContent: { paddingHorizontal: Spacing.lg, paddingBottom: Spacing.lg },
  listHeader: { gap: Spacing.sm, paddingBottom: Spacing.sm, maxWidth: MaxContentWidth, width: '100%', alignSelf: 'center' },
  notice: { borderRadius: Radius.sm, padding: Spacing.md },
  item: { paddingBottom: Spacing.md, maxWidth: MaxContentWidth, width: '100%', alignSelf: 'center' },
  footer: { gap: Spacing.sm, paddingTop: Spacing.xs, maxWidth: MaxContentWidth, width: '100%', alignSelf: 'center' },
  mapScroll: { padding: Spacing.lg },
  mapBox: { flex: 1, paddingHorizontal: Spacing.lg, paddingBottom: Spacing.sm },
});
