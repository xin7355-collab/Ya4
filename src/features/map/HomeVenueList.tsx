/**
 * 首頁清單模式：和地圖標記同一組條件（營業時段；含合法性未查證，與標記件數範圍一致），照縣市、鄉鎮市區往下列。
 *
 * - 照縣市排由伺服器做（FindVenuesFilters.byArea）：一次只拿 20 筆，照名稱拿的話第一頁散在 11 個縣市，「臺北市」底下只列得出
 *   1 個場地（實際 118 個），往下捲時新拿到的又插回已經看過的上面（2026-12-27 前就是這樣）。
 * - 全台一千多個場地，捲到高雄要很久，所以可以只看一個縣市（和找攤位同一個選單）。縣市標題旁邊寫共有幾個，
 *   不到 10 個、件數還沒取得時不寫（src/lib/counts.ts）。
 * - 表頭（標題、搜尋、篩選、切換）放在清單裡一起捲，清單本身就是整頁的捲動容器（不在 ScrollView 裡巢狀虛擬清單）。
 *   換條件時停在原地（KEEP_SCROLL_OFFSET）：按的 chip 就在表頭，畫面跳走會找不到剛剛按的是哪一個。
 * - 整頁（Screen）在這裡畫：網路橫幅（ADR-0016）要知道清單查詢的更新時間與狀態，查詢在這個元件裡。
 */
import { FlashList } from '@shopify/flash-list';
import { useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { VenueCardItem } from '@/components/cards/VenueCardItem';
import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { MapPinOff } from '@/components/common/icons';
import { Screen } from '@/components/common/Screen';
import { ListSkeleton } from '@/components/common/Skeleton';
import { EmptyState, ErrorState } from '@/components/common/StateViews';
import { FilterChip } from '@/components/find/FilterChip';
import { FilterSheet } from '@/components/find/FilterSheet';
import { DISCLAIMER_FEE_RECRUITMENT } from '@/constants/attribution';
import { SESSION_TYPES } from '@/constants/kinds';
import { KEEP_SCROLL_OFFSET } from '@/constants/list';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { countyOptions } from '@/features/find/countyOptions';
import { getCounty } from '@/features/map/adminAreas';
import { HomeHeader } from '@/features/map/HomeHeader';
import { useFindVenues } from '@/features/venues/hooks';
import { useAppTheme } from '@/hooks/useAppTheme';
import { displayCount } from '@/lib/counts';
import { countyCoverage, homeCoverageNote } from '@/lib/coverage';
import { homeListCaption, knownCountyCounts } from '@/lib/homeMap';
import { groupVenuesByArea, type AreaListRow } from '@/lib/mapMarkers';
import type { FindViewMode } from '@/store/find';
import { useUiStore } from '@/store/ui';
import type { CountyVenueCount, FindVenuesFilters, FoundVenue, SessionType } from '@/types/domain';

interface HomeVenueListProps {
  category: SessionType | null;
  onCategoryChange: (c: SessionType | null) => void;
  /** 各縣市件數（首頁的查詢，不另外送請求）；還沒取得時是 undefined */
  countyRows: readonly CountyVenueCount[] | undefined;
  onModeChange: (m: FindViewMode) => void;
  onOpenVenue: (id: string) => void;
}

const countyOrder = (code: string) => getCounty(code)?.sort ?? 999;

export function HomeVenueList({ category, onCategoryChange, countyRows, onModeChange, onOpenVenue }: HomeVenueListProps) {
  const { colors } = useAppTheme();
  const countyCode = useUiStore((s) => s.homeListCounty);
  const setCounty = useUiStore((s) => s.setHomeListCounty);
  const [choosing, setChoosing] = useState(false);
  const county = getCounty(countyCode);
  const filters: FindVenuesFilters = useMemo(
    () => ({ countyCode, sessionTypes: category ? [category] : null, includeUnknownLegal: true, byArea: true }),
    [countyCode, category],
  );
  const result = useFindVenues(filters);
  const rows = groupVenuesByArea(result.venues, countyOrder);

  const sessionLabel = category ? SESSION_TYPES[category].label : null;
  const counts = knownCountyCounts(countyRows, category);

  const header = (
    <HomeHeader
      mode="list"
      onModeChange={onModeChange}
      category={category}
      onCategoryChange={onCategoryChange}
      modeCaption={homeListCaption(sessionLabel, county?.name ?? null)}
      coverageNote={category ? homeCoverageNote(countyCoverage(countyRows, county ? [county.code] : undefined), 'list') : null}
      areaFilter={
        <View style={styles.areaFilter}>
          <FilterChip label="縣市" value={county?.name ?? null} hasMenu onPress={() => setChoosing(true)} />
          {/* 新的一份還沒回來，清單還是上一份的：說明已經換了，要看得出來正在換 */}
          {result.isPlaceholderData ? <ActivityIndicator color={colors.tint} accessibilityLabel="更新中" /> : null}
        </View>
      }
    />
  );

  const footer = (
    <View style={styles.footer}>
      {result.isFetchingNextPage ? <ActivityIndicator color={colors.tint} accessibilityLabel="載入中" /> : null}
      {result.hasNextPage && !result.isFetchingNextPage ? (
        <Button label="載入更多" variant="outline" onPress={() => void result.fetchNextPage()} />
      ) : null}
      {result.venues.length > 0 ? (
        <>
          <AppText variant="caption" color="textSecondary" tabular>
            已顯示 {result.venues.length} 筆{result.hasNextPage ? '（還有更多）' : ''}
          </AppText>
          <AppText variant="caption" color="textSecondary">
            {DISCLAIMER_FEE_RECRUITMENT}
          </AppText>
        </>
      ) : null}
    </View>
  );

  // 先看資料，再看錯誤（ADR-0016）：手上有（離線快取的）結果就照常顯示，重新整理失敗交給上方的網路橫幅
  const empty =
    result.data !== undefined ? (
      <EmptyState
        icon={MapPinOff}
        title={`${county?.name ?? ''}目前沒有${sessionLabel ? `「${sessionLabel}」的資料` : '收錄場地'}`}
        message={county ? '換一個營業時段或縣市，或看全台。' : '換一個營業時段，或回到地圖看看各縣市。'}
        action={
          county ? (
            <Button label="看全台" variant="outline" onPress={() => setCounty(null)} />
          ) : (
            <Button label="回到地圖" variant="outline" onPress={() => onModeChange('map')} />
          )
        }
      />
    ) : result.isError ? (
      <ErrorState error={result.error} onRetry={() => void result.refetch()} />
    ) : (
      <ListSkeleton rows={4} />
    );

  return (
    <Screen edges={['top']} scroll={false} networkQueries={[result]}>
      <FlashList<AreaListRow<FoundVenue>>
        data={rows}
        maintainVisibleContentPosition={KEEP_SCROLL_OFFSET}
        keyExtractor={(r) => r.key}
        getItemType={(r) => r.type}
        renderItem={({ item }) => {
          if (item.type === 'county') {
            const total = displayCount(counts?.[item.countyCode]);
            return (
              <View style={[styles.item, styles.countyHeader]}>
                <AppText variant="heading" accessibilityRole="header">
                  {item.title}
                </AppText>
                {total !== null ? (
                  <AppText variant="caption" color="textSecondary" tabular>
                    {total} 個場地
                  </AppText>
                ) : null}
              </View>
            );
          }
          if (item.type === 'district') {
            return (
              <View style={styles.item}>
                <AppText variant="captionStrong" color="textSecondary">
                  {item.title}
                </AppText>
              </View>
            );
          }
          return (
            <View style={[styles.item, styles.venue]}>
              <VenueCardItem venue={item.venue} onPress={() => onOpenVenue(item.venue.id)} />
            </View>
          );
        }}
        ListHeaderComponent={<View style={styles.header}>{header}</View>}
        ListFooterComponent={footer}
        ListEmptyComponent={<View style={styles.item}>{empty}</View>}
        onEndReached={() => {
          // 失敗時不自動再載（離線時立刻失敗、頁尾變化又觸發 onEndReached，會一直重送）；「載入更多」按鈕可手動再試
          if (result.hasNextPage && !result.isFetchingNextPage && !result.isError) void result.fetchNextPage();
        }}
        onEndReachedThreshold={0.5}
        contentContainerStyle={styles.content}
      />
      <FilterSheet<string>
        visible={choosing}
        title="縣市"
        description={sessionLabel ? `不選＝全台。數字是有「${sessionLabel}」的場地。` : '不選＝全台。'}
        options={countyOptions(counts, sessionLabel)}
        selected={county ? [county.code] : []}
        onChange={(v) => setCounty(v[0] ?? null)}
        onClose={() => setChoosing(false)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: Spacing.xxl },
  header: { paddingHorizontal: Spacing.lg, paddingBottom: Spacing.md, width: '100%', maxWidth: MaxContentWidth, alignSelf: 'center' },
  areaFilter: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  item: { paddingHorizontal: Spacing.lg, width: '100%', maxWidth: MaxContentWidth, alignSelf: 'center' },
  // 字放大時件數換到下一行，不擠扁縣市名稱
  countyHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    columnGap: Spacing.sm,
    paddingTop: Spacing.md,
    paddingBottom: Spacing.xs,
  },
  venue: { paddingVertical: Spacing.xs },
  footer: { gap: Spacing.sm, paddingHorizontal: Spacing.lg, paddingTop: Spacing.md, width: '100%', maxWidth: MaxContentWidth, alignSelf: 'center' },
});
