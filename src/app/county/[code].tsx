/**
 * 縣市頁（APP_SPEC §4.2）：
 * - 試點（臺中市）：鄉鎮市區地圖、時段分類磚（全縣市）、鄉鎮市區清單（含場地數）
 * - 非試點縣市：淡色地圖＋「{縣市}資料建置中」空狀態（說明＋「看臺中試點」），
 *   畫面上不出現任何「0」；鄉鎮市區清單預設收合
 */
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';

import { SessionTypeTiles } from '@/components/cards/SessionTypeTiles';
import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CirclePlus, Construction, MapPinned } from '@/components/common/icons';
import { ListRow } from '@/components/common/ListRow';
import { Screen } from '@/components/common/Screen';
import { SectionHeader } from '@/components/common/SectionHeader';
import { ListSkeleton } from '@/components/common/Skeleton';
import { EmptyState, ErrorState } from '@/components/common/StateViews';
import { CountyMap } from '@/components/map/CountyMap';
import { DISTRICT_TILE_TYPES, SESSION_TYPES, tileOfSession, type DistrictTileType } from '@/constants/kinds';
import { PILOT_COUNTY_CODE, REGION_LABEL } from '@/constants/regions';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { getCounty, getCountyMap } from '@/features/map/adminAreas';
import { useDistrictCounts } from '@/features/venues/hooks';
import { useAppTheme } from '@/hooks/useAppTheme';
import type { DistrictVenueCount, SessionType } from '@/types/domain';

function tileCounts(row: DistrictVenueCount | undefined): Partial<Record<DistrictTileType, number>> {
  const out: Partial<Record<DistrictTileType, number>> = {};
  if (!row) return out;
  for (const [t, n] of Object.entries(row.bySession) as [SessionType, number][]) {
    const tile = tileOfSession(t);
    out[tile] = (out[tile] ?? 0) + n;
  }
  return out;
}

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

  const mapWidth = Math.min(width, MaxContentWidth) - Spacing.lg * 2;

  const countyTiles = useMemo(() => {
    const out: Partial<Record<DistrictTileType, number>> = {};
    for (const row of counts.data ?? []) {
      for (const [t, n] of Object.entries(tileCounts(row)) as [DistrictTileType, number][]) {
        out[t] = (out[t] ?? 0) + n;
      }
    }
    return out;
  }, [counts.data]);

  const totalByDistrict = useMemo(() => {
    const m: Record<string, number> = {};
    for (const row of counts.data ?? []) {
      m[row.districtCode] = tile ? (tileCounts(row)[tile] ?? 0) : row.total;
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
  // 件數查詢失敗時不知道各區有沒有場地：清單照樣可點，但不顯示件數也不淡化
  const countsKnown = counts.isSuccess;
  const districts = [...asset.districts].sort((a, b) => {
    const diff = (totalByDistrict[b.code] ?? 0) - (totalByDistrict[a.code] ?? 0);
    return diff !== 0 ? diff : a.code.localeCompare(b.code);
  });

  return (
    <Screen>
      <Stack.Screen options={{ title: county.name }} />
      {header}

      <CountyMap
        countyCode={county.code}
        width={mapWidth}
        counts={totalByDistrict}
        onSelectDistrict={openDistrict}
      />

      {counts.isError ? <ErrorState error={counts.error} onRetry={() => counts.refetch()} /> : null}

      {hasData ? (
        <View style={styles.section}>
          <SectionHeader title="依營業時段" subtitle="點選分類，下方清單只顯示有該時段的區" />
          <SessionTypeTiles counts={countyTiles} selected={tile} onSelect={setTile} />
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
          <View>
            {districts.map((d) => {
              const n = totalByDistrict[d.code] ?? 0;
              const countText = countsKnown ? (n > 0 ? `${n} 個場地` : '尚無收錄場地') : null;
              return (
                <ListRow
                  key={d.code}
                  title={d.name}
                  subtitle={countText}
                  dimmed={countsKnown && n === 0}
                  onPress={() => openDistrict(d.code)}
                  accessibilityLabel={countText ? `${d.name}，${countText}` : d.name}
                />
              );
            })}
          </View>
        )}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { gap: 2, paddingTop: Spacing.sm },
  section: { gap: Spacing.md },
  emptyCard: { alignItems: 'center', gap: Spacing.md, paddingVertical: Spacing.xl },
  center: { textAlign: 'center' },
  fullWidth: { alignSelf: 'stretch' },
});
