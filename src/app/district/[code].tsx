/**
 * 鄉鎮市區頁：時段分類磚（早市／黃昏市場／夜市／其他）＋場地清單（FlashList）＋地圖模式。
 * 分類以 venue_sessions.session_type 為準（同一公有市場可同時出現在早市與黃昏市場）。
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
import { MIN_TOUCH, MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { getDistrict } from '@/features/map/adminAreas';
import { useDistrictCounts, useDistrictVenues, useVenuesInBBox } from '@/features/venues/hooks';
import { useAppTheme } from '@/hooks/useAppTheme';
import { matchesTile } from '@/lib/mapMarkers';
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

  const tileCounts = useMemo(() => {
    const row = district ? counts.byDistrict[district.code] : undefined;
    const out: Partial<Record<DistrictTileType, number>> = {};
    for (const [t, n] of Object.entries(row?.bySession ?? {}) as [SessionType, number][]) {
      const k = tileOfSession(t);
      out[k] = (out[k] ?? 0) + n;
    }
    return out;
  }, [counts.byDistrict, district]);

  const list: VenueCard[] = useMemo(() => {
    const data = venues.data ?? [];
    // 「其他」磚合併多種時段，伺服器端無法單一篩選；與地圖標記共用同一個判斷，避免兩處分類規則分歧
    if (tile === 'other') return data.filter((v) => matchesTile(v.sessionTypes, tile));
    return data;
  }, [venues.data, tile]);

  const pins: VenuePin[] = useMemo(() => {
    const m = new Map<string, VenuePin>();
    for (const v of list) m.set(v.id, v);
    for (const p of bboxPins.data ?? []) {
      if (!tile || p.sessionTypes.some((t) => tileOfSession(t) === tile)) m.set(p.id, p);
    }
    return Array.from(m.values());
  }, [list, bboxPins.data, tile]);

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
      <SessionTypeTiles counts={tileCounts} countsKnown={counts.isSuccess} selected={tile} onSelect={setTile} />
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
        />
      ) : null}
    </View>
  );

  // 先看資料，再看錯誤（ADR-0016）：手上有（離線快取的）清單就照常顯示，重新整理失敗交給上方的網路橫幅；
  // 完全沒有資料才用全頁錯誤（離線時 ErrorState 會改說「目前離線」）
  const empty =
    venues.data !== undefined ? (
      <EmptyState
        title={tile ? `這一區還沒有「${SESSION_TYPES[tile].label}」` : '這一區還沒有收錄場地'}
        message="資料建置中，歡迎投稿。只收錄有管理單位或合法招商的地點。"
        action={<Button label="我要投稿" variant="outline" onPress={() => router.push('/submit')} />}
      />
    ) : venues.isError ? (
      <ErrorState error={venues.error} onRetry={() => venues.refetch()} />
    ) : (
      <ListSkeleton rows={3} />
    );

  return (
    <Screen scroll={false} networkQueries={[counts, venues]}>
      <Stack.Screen options={{ title: `${district.countyName}${district.name}` }} />
      <FlashList
        data={mode === 'list' ? list : []}
        keyExtractor={(v) => v.id}
        renderItem={({ item }) => (
          <View style={styles.item}>
            <VenueCardItem venue={item} onPress={() => openVenue(item.id)} />
          </View>
        )}
        ListHeaderComponent={header}
        ListEmptyComponent={mode === 'list' ? empty : null}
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
