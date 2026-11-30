/**
 * L2 縣市 → 鄉鎮市區地圖（每縣市一個 JSON，延遲載入）。
 * 有場地的區上色（mapActive），沒有的區淡化（mapLandDim）；點擊區 → 區域頁。
 * 面積太小的區不顯示標籤（下方有完整清單）。
 * 標籤色依底下的填色切換（DESIGN §6.1、src/lib/mapColors.ts），外加對比色光暈。
 * `dimmed`：非試點縣市整張圖淡化、不顯示件數。
 */
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { G, Path, Rect, Text as SvgText } from 'react-native-svg';

import { AppText } from '@/components/common/AppText';
import { MAP_ATTRIBUTION_SHORT } from '@/constants/attribution';
import { Spacing } from '@/constants/theme';
import { getCounty, getCountyMap } from '@/features/map/adminAreas';
import { useAppTheme } from '@/hooks/useAppTheme';
import { mapLabelColors } from '@/lib/mapColors';
import { pathBBox, placeLabels, type SvgBox } from '@/lib/svgPath';

/** 標籤目標字級（pt） */
const LABEL_PT = 11;

/** VoiceOver：整張圖當一張圖片唸摘要（理由同 TaiwanMap：path 外框中心常落在鄰區，點兩下會導錯區） */
const ignoreAccessibilityTap = () => undefined;

interface CountyMapProps {
  countyCode: string;
  width: number;
  /** 各區場地數 */
  counts: Record<string, number>;
  onSelectDistrict: (districtCode: string) => void;
  /** 非試點縣市：全部淡化 */
  dimmed?: boolean;
}

export function CountyMap({ countyCode, width, counts, onSelectDistrict, dimmed = false }: CountyMapProps) {
  const { colors } = useAppTheme();
  const asset = useMemo(() => getCountyMap(countyCode), [countyCode]);
  const [pressedCode, setPressedCode] = useState<string | null>(null);

  const districts = useMemo(
    () => (asset?.districts ?? []).map((d) => ({ ...d, box: pathBBox(d.d) as SvgBox })),
    [asset],
  );

  const vw = asset?.viewBox[2] ?? 1;
  const pxPerUnit = width / vw;
  const fontSize = LABEL_PT / pxPerUnit;

  // 面積夠大才放標籤，再依面積做重疊避讓（市中心的小區常互相擠壓）
  const labelled = useMemo(() => {
    const fits = districts.filter(
      (d) => d.box.width >= d.name.length * fontSize * 1.05 && d.box.height >= fontSize * 1.5,
    );
    return placeLabels(
      fits.map((d) => ({
        id: d.code,
        x: d.labelPoint[0],
        y: d.labelPoint[1],
        width: d.name.length * fontSize,
        height: fontSize * 1.1,
        priority: d.box.width * d.box.height,
      })),
      fontSize * 0.2,
    );
  }, [districts, fontSize]);

  if (!asset) return null;
  const [vx, vy, , vh] = asset.viewBox;
  const height = vh * pxPerUnit;
  const countyName = getCounty(countyCode)?.name ?? '';
  const withData = dimmed ? 0 : districts.filter((d) => (counts[d.code] ?? 0) > 0).length;
  const a11yLabel = dimmed
    ? `${countyName}鄉鎮市區地圖，資料建置中。`
    : `${countyName}鄉鎮市區地圖，${withData} 個區已有收錄場地。`;

  /** 按壓：mapActive＋mapHighlight 描邊；有資料：mapActive；無資料或非試點：mapLandDim */
  function fillOf(code: string): string {
    if (pressedCode === code) return colors.mapActive;
    if (dimmed) return colors.mapLandDim;
    return (counts[code] ?? 0) > 0 ? colors.mapActive : colors.mapLandDim;
  }

  return (
    <View>
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={a11yLabel}
        accessibilityHint="地圖下方的鄉鎮市區清單可以逐一選擇"
        onAccessibilityTap={ignoreAccessibilityTap}>
        <Svg width={width} height={height} viewBox={`${vx} ${vy} ${vw} ${vh}`}>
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
                    strokeWidth={fontSize * 0.22}
                    strokeLinejoin="round">
                    {d.name}
                  </SvgText>,
                  <SvgText key={`label-${d.code}`} {...common} fill={label.fill}>
                    {d.name}
                  </SvgText>,
                ];
              })}
          </G>
        </Svg>
      </View>
      <AppText variant="caption" color="textSecondary" style={styles.attribution}>
        {MAP_ATTRIBUTION_SHORT}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  attribution: { fontSize: 11, lineHeight: 16, marginTop: Spacing.xs, textAlign: 'right' },
});
