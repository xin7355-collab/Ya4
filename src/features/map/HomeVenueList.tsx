/**
 * 首頁清單模式：與地圖標記同一組條件（營業時段；含合法性未查證，與標記件數範圍一致），
 * 依「縣市 → 鄉鎮市區」分組（src/lib/mapMarkers.ts groupVenuesByArea），FlashList 分頁（每頁 20 筆，捲到底載下一頁）。
 * 表頭（標題、搜尋、篩選、切換）由呼叫端傳入，清單本身就是整頁的捲動容器（不在 ScrollView 裡巢狀虛擬清單）。
 * 整頁（Screen）在這裡畫：網路橫幅（ADR-0016）要知道清單查詢的更新時間與狀態，查詢在這個元件裡。
 */
import { FlashList } from '@shopify/flash-list';
import type { ReactElement } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { VenueCardItem } from '@/components/cards/VenueCardItem';
import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { MapPinOff } from '@/components/common/icons';
import { Screen } from '@/components/common/Screen';
import { ListSkeleton } from '@/components/common/Skeleton';
import { EmptyState, ErrorState } from '@/components/common/StateViews';
import { DISCLAIMER_FEE_RECRUITMENT } from '@/constants/attribution';
import { SESSION_TYPES } from '@/constants/kinds';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { getCounty } from '@/features/map/adminAreas';
import { useFindVenues } from '@/features/venues/hooks';
import { useAppTheme } from '@/hooks/useAppTheme';
import { groupVenuesByArea, type AreaListRow } from '@/lib/mapMarkers';
import type { FindVenuesFilters, FoundVenue, SessionType } from '@/types/domain';

interface HomeVenueListProps {
  filters: FindVenuesFilters;
  category: SessionType | null;
  header: ReactElement;
  onOpenVenue: (id: string) => void;
  onShowMap: () => void;
}

const countyOrder = (code: string) => getCounty(code)?.sort ?? 999;

export function HomeVenueList({ filters, category, header, onOpenVenue, onShowMap }: HomeVenueListProps) {
  const { colors } = useAppTheme();
  const result = useFindVenues(filters);
  const rows = groupVenuesByArea(result.venues, countyOrder);

  const footer = (
    <View style={styles.footer}>
      {result.isFetchingNextPage ? <ActivityIndicator color={colors.tint} accessibilityLabel="載入中" /> : null}
      {result.hasNextPage && !result.isFetchingNextPage ? (
        <Button label="載入更多" variant="outline" onPress={() => void result.fetchNextPage()} />
      ) : null}
      {result.venues.length > 0 ? (
        <>
          <AppText variant="caption" color="textSecondary" tabular>
            已顯示 {result.venues.length} 筆{result.hasNextPage ? '（還有更多）' : ''}；依縣市、鄉鎮市區分組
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
        title={category ? `目前沒有「${SESSION_TYPES[category].label}」的資料` : '目前沒有收錄場地'}
        message="換一個營業時段，或回到地圖看看各縣市。"
        action={<Button label="回到地圖" variant="outline" onPress={onShowMap} />}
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
        keyExtractor={(r) => r.key}
        getItemType={(r) => r.type}
        renderItem={({ item }) => {
          if (item.type === 'county') {
            return (
              <View style={[styles.item, styles.countyHeader]}>
                <AppText variant="heading" accessibilityRole="header">
                  {item.title}
                </AppText>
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
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: Spacing.xxl },
  header: { paddingHorizontal: Spacing.lg, paddingBottom: Spacing.md, width: '100%', maxWidth: MaxContentWidth, alignSelf: 'center' },
  item: { paddingHorizontal: Spacing.lg, width: '100%', maxWidth: MaxContentWidth, alignSelf: 'center' },
  countyHeader: { paddingTop: Spacing.md, paddingBottom: Spacing.xs },
  venue: { paddingVertical: Spacing.xs },
  footer: { gap: Spacing.sm, paddingHorizontal: Spacing.lg, paddingTop: Spacing.md, width: '100%', maxWidth: MaxContentWidth, alignSelf: 'center' },
});
