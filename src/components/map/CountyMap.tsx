/**
 * L2 縣市 → 鄉鎮市區地圖（每縣市一個 JSON，延遲載入）。
 * 有場地的區上色（mapActive），沒有的區淡化（mapLandDim）；點擊區 → 區域頁。
 * 面積太小的區不顯示標籤（下方有完整清單）。
 * 標籤色依底下的填色切換（DESIGN §6.1、src/lib/mapColors.ts），外加對比色光暈。
 * `dimmed`：沒有收錄場地的縣市整張圖淡化、不顯示件數。
 *
 * 場地標記（venues，DESIGN §地圖頁「地點標記」）：
 * - 經緯度用地圖資產裡的投影參數畫到同一張 SVG 上（src/lib/mapProjection.ts，與 d3 產生器同一個公式）
 * - 標記是疊在 SVG 上的 44pt 按鈕；距離 < 44pt 的合成群聚（顯示件數），點群聚 → 地圖放大到那一帶，
 *   放大到上限仍分不開（同一棟建物）才交給呼叫端列清單（onSelectCluster）
 * - 被標記蓋住的鄉鎮市區名稱不畫（標記優先；完整名稱在下方清單）
 * - 名稱的點擊範圍：名稱常比自己的區寬（窄長的區、海線），點到字的邊緣會落到隔壁區；
 *   每個畫出來的名稱上面疊一個同樣大小的透明框，點到字就進那個區（DESIGN §6.1，src/lib/mapHitAreas.ts）
 * - 放大後地圖下方有「看全縣市」（不放在地圖上，避免蓋住標記）；換縣市時回到全圖
 */
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Svg, { G, Path, Rect, Text as SvgText } from 'react-native-svg';

import { AppText } from '@/components/common/AppText';
import { RotateCcw } from '@/components/common/icons';
import { SESSION_TYPES, type DistrictTileType } from '@/constants/kinds';
import { FontScaleCap } from '@/constants/fontScale';
import { MIN_TOUCH, Radius, Spacing, shadowFor } from '@/constants/theme';
import { getCounty, getCountyMap } from '@/features/map/adminAreas';
import { useAppTheme } from '@/hooks/useAppTheme';
import { MAP_LABEL_HALO_RATIO, mapLabelColors } from '@/lib/mapColors';
import { labelBox } from '@/lib/mapHitAreas';
import {
  TILE_SESSION_TYPES,
  clusterAccessibilityLabel,
  clusterDotWidth,
  clusterScreenPoints,
  svgToScreen,
  venueMarkerAccessibilityLabel,
  zoomBoxFor,
} from '@/lib/mapMarkers';
import { projectToMap } from '@/lib/mapProjection';
import { pathBBox, placeLabels, type SvgBox } from '@/lib/svgPath';
import type { SessionType } from '@/types/domain';
import type { SvgPoint } from '@/types/map';

import { MapAttribution } from './MapAttribution';
import { ClusterMarker, MARKER_HIT, VENUE_DOT, VenueMarker } from './MapMarkers';

/** 標籤目標字級（pt） */
const LABEL_PT = 11;
/** 名稱框高度＝字級 × 1.1（名稱避讓與名稱點擊範圍用同一個框） */
const LABEL_BOX_HEIGHT = 1.1;
/** 相對整張縣市圖的最大放大倍率（再大，簡化過的邊界會明顯失真） */
export const MAX_COUNTY_ZOOM = 8;

/** VoiceOver：整張圖當一張圖片唸摘要（理由同 TaiwanMap：path 外框中心常落在鄰區，點兩下會導錯區） */
const ignoreAccessibilityTap = () => undefined;

/** 縣市圖上的一個場地（find_venues 的一列即可） */
export interface CountyMapVenue {
  id: string;
  name: string;
  districtCode: string;
  districtName: string;
  lng: number;
  lat: number;
  sessionTypes: SessionType[];
}

interface CountyMapProps {
  countyCode: string;
  width: number;
  /** 各區場地數 */
  counts: Record<string, number>;
  onSelectDistrict: (districtCode: string) => void;
  /** 沒有收錄場地的縣市：全部淡化 */
  dimmed?: boolean;
  /** 場地標記 */
  venues?: readonly CountyMapVenue[];
  /** 目前篩選的時段分類（標記顏色用該分類；null＝場地的第一個時段） */
  tile?: DistrictTileType | null;
  selectedVenueId?: string | null;
  onSelectVenue?: (id: string) => void;
  /** 放大到上限仍分不開的一群場地 */
  onSelectCluster?: (ids: string[]) => void;
}

/** 標記顏色與圖示：篩選中的分類優先，否則場地的第一個時段 */
function markerKind(sessionTypes: readonly SessionType[], tile: DistrictTileType | null): SessionType {
  if (tile) return sessionTypes.find((t) => TILE_SESSION_TYPES[tile].includes(t)) ?? TILE_SESSION_TYPES[tile][0];
  return sessionTypes[0] ?? 'other';
}

export function CountyMap({
  countyCode,
  width,
  counts,
  onSelectDistrict,
  dimmed = false,
  venues = [],
  tile = null,
  selectedVenueId = null,
  onSelectVenue,
  onSelectCluster,
}: CountyMapProps) {
  const { colors, isDark } = useAppTheme();
  const asset = useMemo(() => getCountyMap(countyCode), [countyCode]);
  const [pressedCode, setPressedCode] = useState<string | null>(null);
  const full: SvgBox = useMemo(() => {
    const [x, y, w, h] = asset?.viewBox ?? [0, 0, 1, 1];
    return { x, y, width: w, height: h };
  }, [asset]);
  // 放大狀態跟著縣市走：換縣市就回到全圖
  const [zoomState, setZoomState] = useState<{ county: string; box: SvgBox; zoom: number } | null>(null);
  const zoom = zoomState?.county === countyCode ? zoomState : null;
  const view = zoom?.box ?? full;
  const zoomLevel = zoom?.zoom ?? 1;

  const districts = useMemo(
    () => (asset?.districts ?? []).map((d) => ({ ...d, box: pathBBox(d.d) as SvgBox })),
    [asset],
  );

  const pxPerUnit = width / view.width;
  const height = full.height * (width / full.width);
  const fontSize = LABEL_PT / pxPerUnit;

  // 場地 → SVG 座標（依鄉鎮市區代碼挑投影群組；金門縣烏坵鄉在插圖框）
  const projected = useMemo(() => {
    if (!asset) return [];
    const out: { venue: CountyMapVenue; p: SvgPoint }[] = [];
    for (const v of venues) {
      const p = projectToMap(asset, v.lng, v.lat, v.districtCode);
      if (p) out.push({ venue: v, p });
    }
    return out;
  }, [asset, venues]);

  // 畫面座標＋群聚（只算目前可視範圍內的點）
  const clusters = useMemo(() => {
    const visible = projected
      .map(({ venue, p }) => ({ id: venue.id, ...svgToScreen(p, view, pxPerUnit) }))
      .filter((s) => s.x >= 0 && s.x <= width && s.y >= 0 && s.y <= height);
    return clusterScreenPoints(visible, MARKER_HIT);
  }, [projected, view, pxPerUnit, width, height]);

  // 面積夠大才放標籤，再依面積做重疊避讓（市中心的小區常互相擠壓）；被標記蓋住的名稱不畫
  const labelled = useMemo(() => {
    // 放大時只放可視範圍內的標籤（範圍外的會被 SVG 裁掉，不必參與避讓）
    const inView = (x: number, y: number) =>
      x >= view.x && x <= view.x + view.width && y >= view.y && y <= view.y + view.height;
    const fits = districts.filter(
      (d) =>
        d.box.width >= d.name.length * fontSize * 1.05 &&
        d.box.height >= fontSize * 1.5 &&
        inView(d.labelPoint[0], d.labelPoint[1]),
    );
    const placed = placeLabels(
      fits.map((d) => ({
        id: d.code,
        x: d.labelPoint[0],
        y: d.labelPoint[1],
        width: d.name.length * fontSize,
        height: fontSize * LABEL_BOX_HEIGHT,
        priority: d.box.width * d.box.height,
      })),
      fontSize * 0.2,
    );
    // 一般標記約 VENUE_DOT＋描邊；選取中的標記有雙層外圈，佔到整個 44pt 觸控目標；三位數的群聚比較寬
    const markers = clusters.map((c) => {
      const r = selectedVenueId != null && c.ids.includes(selectedVenueId) ? MARKER_HIT / 2 + 2 : VENUE_DOT / 2 + 4;
      return {
        x: view.x + c.x / pxPerUnit,
        y: view.y + c.y / pxPerUnit,
        r: r / pxPerUnit,
        halfWidth: Math.max(r, clusterDotWidth(c.ids.length) / 2 + 1) / pxPerUnit,
      };
    });
    for (const d of fits) {
      if (!placed.has(d.code)) continue;
      const covered = markers.some(
        (m) =>
          Math.abs(m.x - d.labelPoint[0]) < (d.name.length * fontSize) / 2 + m.halfWidth &&
          Math.abs(m.y - d.labelPoint[1]) < fontSize * 0.55 + m.r,
      );
      if (covered) placed.delete(d.code);
    }
    return placed;
  }, [districts, fontSize, clusters, pxPerUnit, view, selectedVenueId]);

  if (!asset) return null;
  const countyName = getCounty(countyCode)?.name ?? '';
  const withData = dimmed ? 0 : districts.filter((d) => (counts[d.code] ?? 0) > 0).length;
  const a11yLabel = dimmed
    ? `${countyName}鄉鎮市區地圖，資料建置中。`
    : `${countyName}鄉鎮市區地圖，${withData} 個區已有收錄場地。${zoom ? '已放大。' : ''}`;
  const byId = new Map(projected.map((x) => [x.venue.id, x]));

  /** 按壓：mapActive＋mapHighlight 描邊；有資料：mapActive；無資料或整個縣市沒有資料：mapLandDim */
  function fillOf(code: string): string {
    if (pressedCode === code) return colors.mapActive;
    if (dimmed) return colors.mapLandDim;
    return (counts[code] ?? 0) > 0 ? colors.mapActive : colors.mapLandDim;
  }

  const pressCluster = (ids: string[]) => {
    if (zoomLevel >= MAX_COUNTY_ZOOM - 1e-6) {
      onSelectCluster?.(ids);
      return;
    }
    const pts = ids.map((id) => byId.get(id)?.p).filter((p): p is SvgPoint => Boolean(p));
    const next = zoomBoxFor(pts, full, { maxZoom: MAX_COUNTY_ZOOM, minZoom: Math.min(zoomLevel * 2, MAX_COUNTY_ZOOM) });
    setZoomState({ county: countyCode, box: next.box, zoom: next.zoom });
  };

  return (
    <View>
      <View style={{ width, height }} testID="county-map">
        <View
          accessible
          accessibilityRole="image"
          accessibilityLabel={a11yLabel}
          accessibilityHint="地圖下方的鄉鎮市區清單可以逐一選擇"
          onAccessibilityTap={ignoreAccessibilityTap}>
          <Svg width={width} height={height} viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`}>
            {asset.insets.map((inset, i) => {
              const [x, y, w, h] = inset.frame;
              return (
                <G key={`inset-${i}`}>
                  <Rect
                    x={x}
                    y={y}
                    width={w}
                    height={h}
                    rx={8}
                    fill="none"
                    stroke={colors.mapInsetFrame}
                    strokeWidth={1.5 / pxPerUnit}
                    strokeDasharray={`${6 / pxPerUnit} ${4 / pxPerUnit}`}
                  />
                  <SvgText x={x + 6 / pxPerUnit} y={y + fontSize * 1.2} fontSize={fontSize} fill={colors.textSecondary}>
                    {inset.label}
                  </SvgText>
                </G>
              );
            })}
            {districts.map((d) => {
              const isPressed = pressedCode === d.code;
              return (
                <Path
                  key={d.code}
                  d={d.d}
                  fill={fillOf(d.code)}
                  stroke={isPressed ? colors.mapHighlight : colors.mapStroke}
                  strokeWidth={(isPressed ? 3 : 1.2) / pxPerUnit}
                  strokeLinejoin="round"
                  onPressIn={() => setPressedCode(d.code)}
                  onPressOut={() => setPressedCode(null)}
                  onPress={() => onSelectDistrict(d.code)}
                  accessibilityLabel={d.name}
                />
              );
            })}
            <G pointerEvents="none">
              {districts
                .filter((d) => labelled.has(d.code))
                .flatMap((d) => {
                  // 標籤色依底色切換；先畫對比色描邊（halo）再畫字：標籤跨越深淺不同的區塊時仍清楚
                  const label = mapLabelColors(fillOf(d.code), colors);
                  const common = {
                    x: d.labelPoint[0],
                    y: d.labelPoint[1] + fontSize * 0.35,
                    fontSize,
                    fontWeight: '700' as const,
                    textAnchor: 'middle' as const,
                  };
                  return [
                    <SvgText
                      key={`halo-${d.code}`}
                      {...common}
                      fill={label.halo}
                      stroke={label.halo}
                      strokeWidth={fontSize * MAP_LABEL_HALO_RATIO}
                      strokeLinejoin="round">
                      {d.name}
                    </SvgText>,
                    <SvgText key={`label-${d.code}`} {...common} fill={label.fill}>
                      {d.name}
                    </SvgText>,
                  ];
                })}
            </G>
            {/* 名稱的點擊範圍（透明）：點到字就進那個區 */}
            {districts
              .filter((d) => labelled.has(d.code))
              .map((d) => (
                <Rect
                  key={`label-hit-${d.code}`}
                  {...labelBox(d.labelPoint, d.name.length, fontSize, LABEL_BOX_HEIGHT)}
                  fill="#000000"
                  fillOpacity={0.001}
                  onPressIn={() => setPressedCode(d.code)}
                  onPressOut={() => setPressedCode(null)}
                  onPress={() => onSelectDistrict(d.code)}
                  accessibilityLabel={d.name}
                />
              ))}
          </Svg>
        </View>

        {/* 場地標記（44pt 按鈕；群聚顯示件數） */}
        {clusters.map((c) => {
          const x = Math.min(Math.max(c.x, MARKER_HIT / 2), width - MARKER_HIT / 2);
          const y = Math.min(Math.max(c.y, MARKER_HIT / 2), Math.max(height - MARKER_HIT / 2, MARKER_HIT / 2));
          if (c.ids.length === 1) {
            const v = byId.get(c.ids[0])?.venue;
            if (!v) return null;
            const kind = markerKind(v.sessionTypes, tile);
            const meta = SESSION_TYPES[kind];
            return (
              <VenueMarker
                key={c.key}
                x={x}
                y={y}
                color={meta.solid}
                icon={meta.icon}
                accessibilityLabel={venueMarkerAccessibilityLabel(
                  v.name,
                  v.districtName,
                  v.sessionTypes.map((t) => SESSION_TYPES[t].label),
                )}
                selected={selectedVenueId === v.id}
                onPress={() => onSelectVenue?.(v.id)}
              />
            );
          }
          const names = c.ids.map((id) => byId.get(id)?.venue.name ?? '').filter(Boolean);
          const atMax = zoomLevel >= MAX_COUNTY_ZOOM - 1e-6;
          return (
            <ClusterMarker
              key={c.key}
              x={x}
              y={y}
              count={c.ids.length}
              accessibilityLabel={clusterAccessibilityLabel(names)}
              accessibilityHint={atMax ? '列出這幾個場地' : '放大地圖到這一帶'}
              selected={selectedVenueId != null && c.ids.includes(selectedVenueId)}
              onPress={() => pressCluster(c.ids)}
            />
          );
        })}
      </View>
      {/* 放大狀態列放在地圖下方，不蓋住任何標記 */}
      {zoom ? (
        <View style={styles.zoomRow}>
          <AppText variant="caption" color="textSecondary" style={styles.zoomText}>
            {zoomLevel >= MAX_COUNTY_ZOOM - 1e-6 ? '已放到最大；點數字會列出這幾個場地' : '已放大地圖；點數字可再放大'}
          </AppText>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="看全縣市地圖"
            onPress={() => setZoomState(null)}
            style={({ pressed }) => [
              styles.reset,
              shadowFor(isDark, 'card'),
              { backgroundColor: colors.card, borderColor: colors.border, opacity: pressed ? 0.8 : 1 },
            ]}>
            <RotateCcw size={16} color={colors.text} />
            <AppText variant="captionStrong" maxFontSizeMultiplier={FontScaleCap.mapControl}>
              看全縣市
            </AppText>
          </Pressable>
        </View>
      ) : null}
      <MapAttribution />
    </View>
  );
}

const styles = StyleSheet.create({
  // 字放大到旁邊剩不到 160pt 時，按鈕換到下一行、說明用整行寬
  zoomRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: Spacing.sm, marginTop: Spacing.xs },
  zoomText: { flexGrow: 1, flexShrink: 1, flexBasis: 160 },
  reset: {
    minHeight: MIN_TOUCH,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
  },
});
