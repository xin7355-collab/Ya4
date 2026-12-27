/**
 * 鄉鎮市區頁：時段分類磚（早市／黃昏市場／夜市／其他）＋場地清單（FlashList）＋地圖模式。
 * 分類以 venue_sessions.session_type 為準（同一公有市場可同時出現在早市與黃昏市場）。
 * 還不知道是哪一類市場的場地不在任何一個分類裡：磚的下面說有幾個；選了分類卻一筆都沒有時，說它們可能就是、
 * 給「看全部場地」（只說「這一區還沒有夜市」是把沒有資料說成沒有）。
 * 這一區沒有場地、或沒有選的那一類：下面列離這一區最近的場地，不要只剩「我要投稿」。
 */
import { FlashList } from '@shopify/flash-list';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import {
  List,
  MapIcon,
} from '@/components/common/icons';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { SessionTypeTiles } from '@/components/cards/SessionTypeTiles';
import { VenueCardItem } from '@/components/cards/VenueCardItem';
import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Screen } from '@/components/common/Screen';
import { ListSkeleton } from '@/components/common/Skeleton';
import { EmptyState, ErrorState } from '@/components/common/StateViews';
import { VenueMap } from '@/components/map/VenueMap';
import { SESSION_TYPES, tileOfSession, type DistrictTileType } from '@/constants/kinds';
import { KEEP_SCROLL_OFFSET } from '@/constants/list';
import { MIN_TOUCH, MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { getDistrict } from '@/features/map/adminAreas';
import { NearestVenues } from '@/features/venues/NearestVenues';
import { useDistrictCounts, useDistrictVenues, useVenuesInBBox } from '@/features/venues/hooks';
import { useAppTheme } from '@/hooks/useAppTheme';
import { districtCoverage, tileMaybeNote, tilesCoverageNote, untypedCount } from '@/lib/coverage';
import { districtTileCounts, matchesTile } from '@/lib/mapMarkers';
import { noteVenueSource } from '@/services/analytics';
import { useUiStore } from '@/store/ui';
import type { BBox, SessionType, VenueCard, VenuePin } from '@/types/domain';

export default function DistrictScreen() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const router = useRouter();
  const { colors } = useAppTheme();
  const district = getDistrict(code);
  const [tile, setTile] = useState<DistrictTileType | null>(null);
  const mode = useUiStore((s) => s.districtViewMode);
  const setMode = useUiStore((s) => s.setDistrictViewMode);
  const [bbox, setBBox] = useState<BBox | null>(null);

  const counts = useDistrictCounts(district?.countyCode);
  // 早市/黃昏市場/夜市直接交給 repository 篩選；「其他」在前端合併多種時段
  const serverFilter: SessionType | undefined = tile && tile !== 'other' ? tile : undefined;
  const venues = useDistrictVenues(district?.code, serverFilter);
  const bboxPins = useVenuesInBBox(mode === 'map' ? bbox : null);

  // 「其他」磚用不重複場地數：同一場地有兩種「其他類」時段（假日市集＋廟會）只算一次，磚數＝點磚後的清單筆數
  const tileCounts = useMemo(
    () => districtTileCounts(district ? counts.byDistrict[district.code] : undefined),
    [counts.byDistrict, district],
  );

  // 這一區沒有列在件數裡＝0 個場地；件數還沒取得時是 null（不知道就不寫）
  const districtRow = district ? counts.byDistrict[district.code] : undefined;
  const coverage = counts.data !== undefined ? districtCoverage(districtRow ? [districtRow] : []) : null;
  const tilesNote = tilesCoverageNote(coverage);
  // 從搜尋、分享連結進來時沒有縣市頁的件數快取：第一次還沒回來前，分類磚以下先放骨架。以前先畫「場地數未取得」，
  // 件數回來多出一行說明，「清單／地圖模式」就往下移（APP_SPEC §3.4）。失敗過一次（正在重試）就不等了，場地照樣列
  const waitForCounts = counts.isPending && counts.failureCount === 0;
  const untyped = untypedCount(coverage) ?? 0;

  const list: VenueCard[] = useMemo(() => {
    const data = venues.data ?? [];
    // 「其他」磚合併多種時段，伺服器端無法單一篩選；與地圖標記共用同一個判斷，避免兩處分類規則分歧
    if (tile === 'other') return data.filter((v) => matchesTile(v.sessionTypes, tile));
    return data;
  }, [venues.data, tile]);

  const pins: VenuePin[] = useMemo(() => {
    const m = new Map<string, VenuePin>();
    for (const v of list) m.set(v.id, v);
    for (const p of bboxPins.pins) {
      if (!tile || p.sessionTypes.some((t) => tileOfSession(t) === tile)) m.set(p.id, p);
    }
    return Array.from(m.values());
  }, [list, bboxPins.pins, tile]);

  if (!district) {
    return (
      <Screen>
        <Stack.Screen options={{ title: '找不到區域' }} />
        <EmptyState
          title="找不到這個鄉鎮市區"
          message="請回到地圖重新選擇。"
          action={<Button label="回到地圖" variant="outline" onPress={() => router.replace('/')} />}
        />
      </Screen>
    );
  }

  const openVenue = (id: string) => {
    noteVenueSource(id, 'district_list'); // 匿名使用統計：場地頁的來源（不放網址）
    router.push({ pathname: '/venue/[id]', params: { id } });
  };

  const controls = (
    <>
      {/* 先看資料，再看錯誤（ADR-0016）：重新整理失敗時 status 是 error 但件數還在，磚照常顯示數字，
          不要突然變成「場地數未取得」；真的沒有件數（第一次載入就失敗）才說未取得 */}
      <SessionTypeTiles
        counts={tileCounts}
        countsKnown={counts.data !== undefined}
        selected={tile}
        onSelect={setTile}
      />
      {tilesNote ? (
        <AppText variant="caption" color="textSecondary" tabular>
          {tilesNote}
        </AppText>
      ) : null}
      <View style={[styles.segment, { backgroundColor: colors.surfaceMuted }]} accessibilityRole="tablist">
        {(
          [
            { key: 'list', label: '清單', icon: List },
            { key: 'map', label: '地圖模式', icon: MapIcon },
          ] as const
        ).map((opt) => {
          const selected = mode === opt.key;
          const Icon = opt.icon;
          return (
            <Pressable
              key={opt.key}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              // react-native-web 0.21 只認 aria-*（E2E.md 發現 1）；原生兩者合併成同一個 selected
              aria-selected={selected}
              onPress={() => setMode(opt.key)}
              style={[styles.segmentItem, selected && { backgroundColor: colors.card }]}>
              <Icon size={18} color={colors.text} />
              <AppText variant="captionStrong">{opt.label}</AppText>
            </Pressable>
          );
        })}
      </View>
      {tile ? (
        <AppText variant="caption" color="textSecondary">
          篩選：{SESSION_TYPES[tile].label}（再點一次分類可取消）
        </AppText>
      ) : null}
      {mode === 'map' ? (
        <VenueMap
          venues={pins}
          center={{ lng: district.centroid[0], lat: district.centroid[1] }}
          height={360}
          onBBoxChange={setBBox}
          onSelectVenue={openVenue}
          updateFailed={bboxPins.updateFailed}
          onRetryUpdate={bboxPins.retry}
        />
      ) : null}
    </>
  );

  const header = (
    <View style={styles.headerBox}>
      <View style={styles.titleBox}>
        <AppText variant="title" accessibilityRole="header">
          {district.name}
        </AppText>
        <AppText variant="caption" color="textSecondary">
          {district.countyName}
        </AppText>
      </View>
      {waitForCounts ? <ListSkeleton rows={2} /> : controls}
    </View>
  );

  // 先看資料，再看錯誤（ADR-0016）：手上有（離線快取的）清單就照常顯示，重新整理失敗交給上方的網路橫幅；
  // 完全沒有資料才用全頁錯誤（離線時 ErrorState 會改說「目前離線」）。
  // 剛換分類時手上還是上一個分類的清單（keepPreviousData）：上一個是空的，也要等這一類的結果回來才能說沒有
  const empty =
    venues.data !== undefined && !venues.isPlaceholderData ? (
      <>
        {tile && untyped > 0 ? (
          <EmptyState
            title={`這一區還沒有「${SESSION_TYPES[tile].label}」的資料`}
            message={tileMaybeNote(untyped)}
            action={<Button label="看全部場地" variant="outline" onPress={() => setTile(null)} />}
          />
        ) : (
          <EmptyState
            title={tile ? `這一區還沒有「${SESSION_TYPES[tile].label}」的資料` : '這一區還沒有收錄場地'}
            message="資料建置中，歡迎投稿。只收錄有管理單位或合法招商的地點。"
            action={<Button label="我要投稿" variant="outline" onPress={() => router.push('/submit')} />}
          />
        )}
        <NearestVenues district={district} tile={tile} onOpenVenue={openVenue} />
      </>
    ) : venues.isError ? (
      <ErrorState error={venues.error} onRetry={() => venues.refetch()} />
    ) : (
      <ListSkeleton rows={3} />
    );

  return (
    <Screen scroll={false} networkQueries={[counts, venues]}>
      <Stack.Screen options={{ title: `${district.countyName}${district.name}` }} />
      <FlashList
        data={mode === 'list' && !waitForCounts ? list : []}
        // 換分類時停在原地：分類磚在清單的表頭，跟著捲走就按不到了
        maintainVisibleContentPosition={KEEP_SCROLL_OFFSET}
        keyExtractor={(v) => v.id}
        renderItem={({ item }) => (
          <View style={styles.item}>
            <VenueCardItem venue={item} onPress={() => openVenue(item.id)} />
          </View>
        )}
        ListHeaderComponent={header}
        ListEmptyComponent={mode === 'list' && !waitForCounts ? empty : null}
        contentContainerStyle={styles.content}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: Spacing.lg, paddingBottom: Spacing.xxl },
  headerBox: { gap: Spacing.md, paddingBottom: Spacing.md, maxWidth: MaxContentWidth, width: '100%', alignSelf: 'center' },
  titleBox: { gap: 2, paddingTop: Spacing.sm },
  item: { paddingBottom: Spacing.md, maxWidth: MaxContentWidth, width: '100%', alignSelf: 'center' },
  segment: { flexDirection: 'row', borderRadius: Radius.md, padding: 3, gap: 3 },
  segmentItem: {
    flex: 1,
    minHeight: MIN_TOUCH, // HIG 44pt（原 42pt）
    borderRadius: Radius.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.xs,
  },
});
