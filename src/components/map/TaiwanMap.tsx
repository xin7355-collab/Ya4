/**
 * L1 全台縣市地圖（react-native-svg，預先計算的 path；Expo Go 相容、零 API key）。
 *
 * - 依螢幕寬度縮放（viewBox 取內容外框，不留多餘空白；幾何在 src/lib/taiwanMapGeometry.ts）
 * - 有場地資料的縣市上色；區域篩選時其他縣市變淡
 * - 點擊縣市：Reanimated 高亮＋放大後再導覽；「減少動態效果」開啟時直接導覽、不放大
 * - 點擊範圍由下而上（DESIGN §6.1）：縣市色塊 → 小縣市放大點擊區（螢幕半徑 ≥ 22pt，
 *   跟別的縣市重疊的部分歸代表點較近者）→ 名稱（點到字就進那個縣市）→ 插圖框（金門、馬祖整個框）。
 *   面積太小的縣市不顯示名稱（地圖下方的縣市 chip 清單是等價的無障礙路徑）
 * - 縣市彙總標記（markers）：疊在 SVG 上的 RN 按鈕（MapMarkers.tsx），泡泡寫「名稱＋件數」、互相推開不重疊、
 *   尾巴指回代表點（排版在 src/lib/countyMarkerLayout.ts）。有標記的縣市名稱寫在泡泡裡，地圖上不再畫一次；
 *   其他縣市的名稱被標記蓋住就不畫（標記優先，完整名稱在下方 chip 清單）。
 *   點標記＝開底部摘要卡（onSelectMarker），點縣市色塊＝直接進縣市頁（onSelectCounty，維持原本行為）
 * - userPoint：「附近」定位後，目前位置投影到同一張圖上（src/lib/mapProjection.ts；只在本機畫，不送出）
 */
import { useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import Svg, { G, Path, Rect, Text as SvgText } from 'react-native-svg';

import { taiwanMap } from '@/assets/maps';
import { SMALL_COUNTY_CODES } from '@/constants/regions';
import { Motion } from '@/constants/theme';
import { COUNTIES } from '@/features/map/adminAreas';
import { useAppTheme } from '@/hooks/useAppTheme';
import { useFontScale } from '@/hooks/useFontScale';
import { layoutCountyMarkers } from '@/lib/countyMarkerLayout';
import { taiwanMapA11yLabel } from '@/lib/homeMap';
import { MAP_LABEL_HALO_RATIO, mapLabelColors } from '@/lib/mapColors';
import type { CountyMarker as CountyMarkerData } from '@/lib/mapMarkers';
import { labelsCoveredBy } from '@/lib/mapHitAreas';
import { padBox } from '@/lib/svgPath';
import {
  INSET_TITLE_SIZE,
  TAIWAN_LABEL_SIZE as LABEL_SIZE,
  boxToScreen,
  buildTaiwanGeometry,
  countyLabelBox,
  countyMarkerSpots,
  insetFrame,
  insetTitle,
  smallCountyHitAreas,
  type TaiwanCountyGeom as CountyGeom,
} from '@/lib/taiwanMapGeometry';
import { CREDIBILITY } from '@/constants/kinds';
import type { RegionKey } from '@/types/domain';
import type { SvgPoint } from '@/types/map';

import { CountyMarker, CountyMarkerTails } from './MapMarkers';

const PRESS_ANIMATION_MS = Motion.fast;

/**
 * VoiceOver 把整張地圖當成一張「圖片」唸出摘要，再引導到下方縣市清單（等價的無障礙路徑）。
 * 個別縣市 path 不開放成無障礙元素：VoiceOver 點兩下是點在元素外框中心，
 * 新北市（外框中心落在臺北市）、嘉義縣（中心落在嘉義市）會被導到錯的縣市。
 * onAccessibilityTap 接住點兩下，避免系統把點擊送到地圖正中央的縣市。
 */
const MAP_A11Y_HINT = '地圖下方的縣市清單可以逐一選擇縣市';
const ignoreAccessibilityTap = () => undefined;

interface TaiwanMapProps {
  width: number;
  /** 各縣市場地數（只列 > 0 的縣市） */
  counts: Record<string, number>;
  /** 件數已取得（false＝第一次載入或離線又沒有快取：地圖摘要不說哪些縣市有資料） */
  countsKnown: boolean;
  /** 區域篩選；null = 全部 */
  region: RegionKey | null;
  onSelectCounty: (code: string) => void;
  /** 縣市彙總標記（已依時段篩選、只含件數 ≥ 1 的縣市） */
  markers?: readonly CountyMarkerData[];
  /** 目前開著摘要卡的縣市 */
  selectedMarker?: string | null;
  onSelectMarker?: (code: string) => void;
  /** 標記底色／字色（依時段篩選換色；文字＋數字本身就說明內容，不只靠顏色） */
  markerTone?: { background: string; foreground: string };
  /** 目前位置（已投影的 SVG 座標） */
  userPoint?: SvgPoint | null;
}

/** 沒有給標記時用同一個空陣列（每次都是新的 [] 會讓下面的排版重算） */
const NO_MARKERS: readonly CountyMarkerData[] = [];

export function TaiwanMap({
  width,
  counts,
  countsKnown,
  region,
  onSelectCounty,
  markers = NO_MARKERS,
  selectedMarker = null,
  onSelectMarker,
  markerTone,
  userPoint = null,
}: TaiwanMapProps) {
  const { colors, isDark } = useAppTheme();
  const fontScale = useFontScale();
  const reduceMotion = useReducedMotion();
  // 用行內箭頭函式包起來：react-hooks/use-memo 要求 useMemo 第一個參數是行內函式（React Compiler 才看得懂相依）
  const { viewBox, counties } = useMemo(() => buildTaiwanGeometry(taiwanMap), []);
  const [pressed, setPressed] = useState<CountyGeom | null>(null);
  // 地圖摘要：有資料的縣市照縣市清單順序列出；件數還沒取得時不說（src/lib/homeMap.ts）
  const a11yLabel = taiwanMapA11yLabel(
    countsKnown ? COUNTIES.filter((c) => (counts[c.code] ?? 0) > 0).map((c) => c.name) : null,
    COUNTIES.length,
  );
  const navigating = useRef(false);
  const scale = useSharedValue(1);

  const pxPerUnit = width / viewBox.width;
  const height = viewBox.height * pxPerUnit;

  const handlePress = (geom: CountyGeom) => {
    if (navigating.current) return;
    navigating.current = true;
    setPressed(geom);
    const go = () => {
      navigating.current = false;
      onSelectCounty(geom.code);
      setPressed(null);
    };
    if (reduceMotion) {
      go();
      return;
    }
    scale.value = withSequence(
      withTiming(1.12, { duration: PRESS_ANIMATION_MS }),
      withTiming(1, { duration: PRESS_ANIMATION_MS }),
    );
    setTimeout(go, PRESS_ANIMATION_MS * 2);
  };

  const overlayStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  /** 按壓：mapActive（＋mapHighlight 描邊）；有收錄場地：mapHasData（深）；其餘：mapLand（淡）。ADR-0019 起不分試點 */
  const fillOf = (c: CountyGeom) => {
    if (pressed?.code === c.code) return colors.mapActive;
    if ((counts[c.code] ?? 0) > 0) return colors.mapHasData;
    return colors.mapLand;
  };
  /** 區域篩選時，區域外的縣市變淡（透明度），區域內維持原色並加粗邊框 */
  const isDimmed = (c: CountyGeom) => region !== null && c.region !== region;

  // 金門、馬祖在插圖框內：整個框都是點擊區
  const insetHits = taiwanMap.insets.map((inset) => ({
    ...inset,
    geom: counties.find((c) => c.code === inset.countyCode),
  }));

  const overlayBox = pressed ? padBox(pressed.box, 6) : null;
  const toScreen = (p: SvgPoint) => ({ x: (p[0] - viewBox.x) * pxPerUnit, y: (p[1] - viewBox.y) * pxPerUnit });
  const geomByCode = new Map(counties.map((c) => [c.code, c]));
  const userScreen = userPoint ? toScreen(userPoint) : null;
  const userColor = isDark ? CREDIBILITY.recent.accentDark : CREDIBILITY.recent.accent;

  // 小縣市放大點擊區：螢幕半徑 ≥ 22pt，跟別的縣市重疊的部分歸代表點較近者（src/lib/mapHitAreas.ts）
  const smallHits = useMemo(
    () => smallCountyHitAreas({ viewBox, counties }, SMALL_COUNTY_CODES, pxPerUnit),
    [viewBox, counties, pxPerUnit],
  );

  // 縣市標記：互相推開、排好位置與觸控範圍（順序和 markers 一樣）
  const placements = useMemo(
    () =>
      layoutCountyMarkers(
        countyMarkerSpots({ viewBox, counties }, taiwanMap.insets, markers, pxPerUnit),
        { width, height, obstacles: taiwanMap.insets.map((inset) => boxToScreen(insetFrame(inset), viewBox, pxPerUnit)) },
        fontScale,
      ),
    [viewBox, counties, markers, pxPerUnit, width, height, fontScale],
  );
  const markerBackground = markerTone?.background ?? colors.primary;

  // 畫出來的名稱：放得下、不在淡化的區域外、還沒寫在標記的泡泡裡、也沒被標記蓋住
  // （字被蓋一半像錯字，點下去也會點到標記）
  const marked = new Set(markers.map((m) => m.code));
  const labelCandidates = counties.filter((c) => c.showLabel && !isDimmed(c) && !marked.has(c.code));
  const coveredLabels = labelsCoveredBy(
    labelCandidates.map((c) => ({ code: c.code, box: boxToScreen(countyLabelBox(c), viewBox, pxPerUnit) })),
    placements.map((p) => ({ code: p.code, box: p.hit })),
  );
  const labelled = labelCandidates.filter((c) => !coveredLabels.has(c.code));

  return (
    <View style={{ width, height }} testID="taiwan-map">
      <View
        style={{ width, height }}
        accessible
        accessibilityRole="image"
        accessibilityLabel={a11yLabel}
        accessibilityHint={MAP_A11Y_HINT}
        onAccessibilityTap={ignoreAccessibilityTap}>
        <Svg
          width={width}
          height={height}
          viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}`}>
          {/* 插圖框 */}
          {taiwanMap.insets.map((inset) => {
            const [x, y, w, h] = inset.frame;
            const title = insetTitle(inset);
            return (
              <G key={inset.id}>
                <Rect
                  x={x}
                  y={y}
                  width={w}
                  height={h}
                  rx={10}
                  fill={colors.card}
                  stroke={colors.mapInsetFrame}
                  strokeWidth={2}
                  strokeDasharray="8 6"
                />
                <SvgText x={title.x} y={title.y} fontSize={INSET_TITLE_SIZE} fill={colors.textSecondary} fontWeight="700">
                  {inset.label}
                </SvgText>
              </G>
            );
          })}

          {/* 本島外框陰影（插畫風） */}
          <Path
            d={taiwanMap.outline}
            fill="none"
            stroke={colors.mapShadow}
            strokeWidth={10}
            strokeLinejoin="round"
          />

          {/* 縣市 */}
          {counties.map((c) => (
            <Path
              key={c.code}
              d={c.d}
              fill={fillOf(c)}
              fillOpacity={isDimmed(c) ? 0.3 : 1}
              stroke={region && !isDimmed(c) ? colors.mapLabel : colors.mapStroke}
              strokeWidth={region && !isDimmed(c) ? 3 : 2}
              strokeLinejoin="round"
              onPress={() => handlePress(c)}
              accessibilityLabel={c.name}
            />
          ))}

          {/* 名稱（小縣市不顯示）：字本身不接點擊，點擊交給下面同樣大小的透明框 */}
          <G pointerEvents="none">
            {labelled.flatMap((c) => {
              // 字色依底色切換；先畫對比色描邊（halo）再畫字：名稱超出陸地時仍清楚
              // （澎湖的島比字小，選「夜市」時白字有一半落在海上，米色底看不見）
              const label = mapLabelColors(fillOf(c), colors);
              const common = {
                x: c.labelPoint[0],
                y: c.labelPoint[1] + LABEL_SIZE * 0.35,
                fontSize: LABEL_SIZE,
                fontWeight: '700' as const,
                textAnchor: 'middle' as const,
              };
              return [
                <SvgText
                  key={`halo-${c.code}`}
                  {...common}
                  fill={label.halo}
                  stroke={label.halo}
                  strokeWidth={LABEL_SIZE * MAP_LABEL_HALO_RATIO}
                  strokeLinejoin="round">
                  {c.shortName}
                </SvgText>,
                <SvgText key={`label-${c.code}`} {...common} fill={label.fill}>
                  {c.shortName}
                </SvgText>,
              ];
            })}
          </G>

          {/* 小縣市放大點擊區（透明；在縣市色塊之上、名稱之下） */}
          {smallHits.map((h) => {
            const geom = geomByCode.get(h.code);
            return geom ? (
              <Path
                key={`hit-${h.code}`}
                d={h.d}
                fill="#000000"
                fillOpacity={0.001}
                onPress={() => handlePress(geom)}
                accessibilityLabel={h.name}
              />
            ) : null;
          })}

          {/* 名稱的點擊範圍（透明）：點到字就進那個縣市，即使字超出縣市邊界或壓在小縣市的放大點擊區上 */}
          {labelled.map((c) => (
            <Rect
              key={`label-hit-${c.code}`}
              {...countyLabelBox(c)}
              fill="#000000"
              fillOpacity={0.001}
              onPress={() => handlePress(c)}
              accessibilityLabel={c.name}
            />
          ))}
          {insetHits.map((inset) =>
            inset.geom ? (
              <Rect
                key={`hit-${inset.id}`}
                x={inset.frame[0]}
                y={inset.frame[1]}
                width={inset.frame[2]}
                height={inset.frame[3]}
                fill="#000000"
                fillOpacity={0.001}
                onPress={() => handlePress(inset.geom as CountyGeom)}
                accessibilityLabel={inset.label}
              />
            ) : null,
          )}
        </Svg>

        {/* 點擊動畫：被點的縣市以獨立圖層高亮放大（View transform，原生與網頁一致） */}
        {pressed && overlayBox ? (
          <Animated.View
            pointerEvents="none"
            testID="county-press-highlight"
            style={[
              styles.overlay,
              {
                left: (overlayBox.x - viewBox.x) * pxPerUnit,
                top: (overlayBox.y - viewBox.y) * pxPerUnit,
                width: overlayBox.width * pxPerUnit,
                height: overlayBox.height * pxPerUnit,
              },
              overlayStyle,
            ]}>
            <Svg
              width="100%"
              height="100%"
              viewBox={`${overlayBox.x} ${overlayBox.y} ${overlayBox.width} ${overlayBox.height}`}>
              <Path
                d={pressed.d}
                fill={colors.mapActive}
                stroke={colors.mapHighlight}
                strokeWidth={4}
                strokeLinejoin="round"
              />
            </Svg>
          </Animated.View>
        ) : null}
      </View>

      {/* 目前位置（裝飾；摘要卡會唸出「附近的場地」） */}
      {userScreen ? (
        <View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[
            styles.userDot,
            { left: userScreen.x - USER_DOT / 2, top: userScreen.y - USER_DOT / 2, backgroundColor: userColor, borderColor: colors.mapStroke },
          ]}
        />
      ) : null}

      {/* 縣市彙總標記：尾巴在下、泡泡在上 */}
      <CountyMarkerTails placements={placements} width={width} height={height} color={markerBackground} />
      {placements.map((placement, i) => (
        <CountyMarker
          key={placement.code}
          placement={placement}
          background={markerBackground}
          foreground={markerTone?.foreground ?? colors.onPrimary}
          accessibilityLabel={markers[i].accessibilityLabel}
          selected={selectedMarker === placement.code}
          onPress={() => onSelectMarker?.(placement.code)}
        />
      ))}
    </View>
  );
}

/** 目前位置圓點直徑（pt） */
const USER_DOT = 14;

const styles = StyleSheet.create({
  overlay: { position: 'absolute' },
  userDot: { position: 'absolute', width: USER_DOT, height: USER_DOT, borderRadius: USER_DOT / 2, borderWidth: 2 },
});
