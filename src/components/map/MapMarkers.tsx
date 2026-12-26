/**
 * 地圖標記（疊在 SVG 地圖上的 RN 元件，不畫在 SVG 裡）：
 * - 場地與群聚：觸控目標固定 44×44pt（透明），視覺圓點較小、置中；呼叫端負責標記之間不重疊（mapMarkers.ts 群聚）
 * - 縣市：泡泡寫「名稱＋件數」，位置、大小、觸控範圍都由 countyMarkerLayout.ts 排好（22 個都有標記時也不重疊）
 * - 出現時輕微彈出（DESIGN §動畫「標記輕微彈出」）；開啟「減少動態效果」時直接出現
 * - 鍵盤聚焦（網頁）與選取時加上雙層外圈（深＋淺，任何底色都看得到）：不只靠顏色，選取中的標記也會放大
 * - 每個標記都是按鈕，VoiceOver 唸 accessibilityLabel（場地：「{場地名}，{區}，{時段}」）
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, G, Polygon } from 'react-native-svg';

import { AppText } from '@/components/common/AppText';
import type { LucideIcon } from '@/components/common/icons';
import { FontScaleCap } from '@/constants/fontScale';
import { MIN_TOUCH, Motion } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import {
  COUNTY_MARKER_BORDER,
  COUNTY_MARKER_FONT_SIZE,
  COUNTY_MARKER_LINE_HEIGHT,
  type CountyMarkerPlacement,
} from '@/lib/countyMarkerLayout';
import { CLUSTER_DOT, clusterDotWidth } from '@/lib/mapMarkers';
import type { SvgBox } from '@/lib/svgPath';

export const MARKER_HIT = MIN_TOUCH;
/** 單一場地圓點直徑（pt） */
export const VENUE_DOT = 26;

/** 出現時的輕微彈出：0.6 → 1.08 → 1（約 240ms）；減少動態效果時不播放 */
function usePopIn() {
  const reduceMotion = useReducedMotion();
  const scale = useSharedValue(reduceMotion ? 1 : 0.6);
  const opacity = useSharedValue(reduceMotion ? 1 : 0);
  useEffect(() => {
    if (reduceMotion) {
      scale.value = 1;
      opacity.value = 1;
      return;
    }
    opacity.value = withTiming(1, { duration: Motion.fast });
    scale.value = withSequence(
      withTiming(1.08, { duration: Motion.fast + 40, easing: Easing.out(Easing.cubic) }),
      withTiming(1, { duration: Motion.fast - 40, easing: Easing.inOut(Easing.quad) }),
    );
  }, [opacity, reduceMotion, scale]);
  return useAnimatedStyle(() => ({ opacity: opacity.value, transform: [{ scale: scale.value }] }));
}

interface MarkerButtonProps {
  /** 觸控範圍（相對地圖元件左上角，pt） */
  box: SvgBox;
  accessibilityLabel: string;
  accessibilityHint?: string;
  selected?: boolean;
  /** 疊到其他標記上面（選取中的縣市：外圈比泡泡大，不疊上來會被隔壁的泡泡切掉） */
  raised?: boolean;
  onPress: () => void;
  /** 依聚焦／選取狀態畫視覺 */
  children: (state: { focused: boolean }) => ReactNode;
  testID?: string;
}

/** 以 (x, y) 為中心的 44pt 觸控範圍（場地與群聚標記） */
const slotAround = (x: number, y: number): SvgBox => ({
  x: x - MARKER_HIT / 2,
  y: y - MARKER_HIT / 2,
  width: MARKER_HIT,
  height: MARKER_HIT,
});

/** 透明觸控目標＋彈出動畫；視覺由 children 畫在中心（縣市標記自己指定位置） */
function MarkerButton({
  box,
  accessibilityLabel,
  accessibilityHint,
  selected = false,
  raised = false,
  onPress,
  children,
  testID,
}: MarkerButtonProps) {
  const pop = usePopIn();
  const [focused, setFocused] = useState(false);
  return (
    <Animated.View
      pointerEvents="box-none"
      style={[
        styles.slot,
        { left: box.x, top: box.y, width: box.width, height: box.height },
        raised || focused ? styles.raised : null,
        pop,
      ]}>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityHint={accessibilityHint}
        accessibilityState={{ selected }}
        // react-native-web 0.21 不把 accessibilityState 轉成 aria-*（ViewToggle 同樣處理）
        aria-selected={selected}
        onPress={onPress}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={styles.hit}>
        {children({ focused })}
      </Pressable>
    </Animated.View>
  );
}

/**
 * 聚焦／選取外圈（不只靠顏色：選取時圓點也放大）。
 * 雙層：內圈主文字色（亮色模式深綠／暗色模式米色）＋外圈地圖描邊色（反色）。
 * 標記底下可能是深綠（有資料的縣市、區）也可能是米色（無資料的區），單一顏色的外圈一定會在其中一種底色上看不見
 * （橘色 mapHighlight 在深綠上只有 1.96:1）；雙層外圈對兩種底色都 ≥ 3:1（WCAG 1.4.11，見 DESIGN_QA 紀錄）。
 * 縣市標記的泡泡是長的：給 width 就畫成同樣形狀的外圈。
 */
function Ring({ size, width = size, visible }: { size: number; width?: number; visible: boolean }) {
  const { colors } = useAppTheme();
  if (!visible) return null;
  const layer = (grow: number, borderColor: string) => (
    <View
      pointerEvents="none"
      style={[styles.ring, { width: width + grow, height: size + grow, borderRadius: (size + grow) / 2, borderColor }]}
    />
  );
  return (
    <>
      {layer(16, colors.mapStroke)}
      {layer(10, colors.text)}
    </>
  );
}

export interface VenueMarkerProps {
  x: number;
  y: number;
  color: string;
  icon: LucideIcon;
  accessibilityLabel: string;
  selected: boolean;
  onPress: () => void;
}

/** 單一場地：時段色圓點＋時段圖示（白色），外加白／深色描邊與地圖區隔 */
export function VenueMarker({ x, y, color, icon: Icon, accessibilityLabel, selected, onPress }: VenueMarkerProps) {
  const { colors } = useAppTheme();
  const size = selected ? VENUE_DOT + 6 : VENUE_DOT;
  return (
    <MarkerButton
      box={slotAround(x, y)}
      accessibilityLabel={accessibilityLabel}
      accessibilityHint="開啟場地摘要卡"
      selected={selected}
      onPress={onPress}>
      {({ focused }) => (
        <>
          <Ring size={size} visible={focused || selected} />
          <View
            style={[
              styles.dot,
              { width: size, height: size, borderRadius: size / 2, backgroundColor: color, borderColor: colors.mapStroke },
            ]}>
            <Icon size={selected ? 16 : 14} color="#FFFFFF" strokeWidth={2.5} />
          </View>
        </>
      )}
    </MarkerButton>
  );
}

export interface ClusterMarkerProps {
  x: number;
  y: number;
  count: number;
  accessibilityLabel: string;
  accessibilityHint: string;
  selected: boolean;
  onPress: () => void;
}

/** 群聚：深色圓＋件數（≥ 2 一定顯示數字：這是「這一帶有幾個點」，不是縣市收錄總數，不適用 < 10 規則） */
export function ClusterMarker({ x, y, count, accessibilityLabel, accessibilityHint, selected, onPress }: ClusterMarkerProps) {
  const { colors } = useAppTheme();
  const width = clusterDotWidth(count);
  return (
    <MarkerButton
      box={slotAround(x, y)}
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      selected={selected}
      testID="cluster-marker"
      onPress={onPress}>
      {({ focused }) => (
        <>
          <Ring size={CLUSTER_DOT} width={width} visible={focused || selected} />
          <View
            style={[
              styles.dot,
              {
                width,
                height: CLUSTER_DOT,
                borderRadius: CLUSTER_DOT / 2,
                backgroundColor: colors.secondary,
                borderColor: colors.mapStroke,
              },
            ]}>
            <AppText variant="captionStrong" color={colors.onSecondary} tabular maxFontSizeMultiplier={FontScaleCap.mapMarker}>
              {count}
            </AppText>
          </View>
        </>
      )}
    </MarkerButton>
  );
}

export interface CountyMarkerProps {
  /** 排好的位置與大小（countyMarkerLayout.ts） */
  placement: CountyMarkerPlacement;
  background: string;
  foreground: string;
  accessibilityLabel: string;
  selected: boolean;
  onPress: () => void;
}

/**
 * 全台圖的縣市彙總標記：泡泡寫「名稱＋件數」（插圖框裡只寫件數；沒有字時畫圓點）。
 * 泡泡照排版算好的寬度畫、不加內距：字比估計的寬時還有左右內距可以用，不會折成兩行。
 */
export function CountyMarker({ placement, background, foreground, accessibilityLabel, selected, onPress }: CountyMarkerProps) {
  const { colors } = useAppTheme();
  const { bubble, hit, text } = placement;
  const size = { width: bubble.width, height: bubble.height };
  return (
    <MarkerButton
      box={hit}
      accessibilityLabel={accessibilityLabel}
      accessibilityHint="開啟縣市摘要卡"
      selected={selected}
      raised={selected}
      onPress={onPress}>
      {({ focused }) => (
        <View style={[styles.bubbleSlot, { left: bubble.x - hit.x, top: bubble.y - hit.y }, size]}>
          <Ring size={bubble.height} width={bubble.width} visible={focused || selected} />
          <View
            testID="county-marker-bubble"
            style={[
              styles.bubble,
              size,
              {
                borderRadius: bubble.height / 2,
                backgroundColor: background,
                borderColor: colors.mapStroke,
                transform: [{ scale: selected ? 1.12 : 1 }],
              },
            ]}>
            {text != null ? (
              <AppText
                variant="captionStrong"
                color={foreground}
                tabular
                maxFontSizeMultiplier={FontScaleCap.mapMarker}
                style={styles.bubbleText}>
                {text}
              </AppText>
            ) : (
              <View style={[styles.innerDot, { backgroundColor: foreground }]} />
            )}
          </View>
        </View>
      )}
    </MarkerButton>
  );
}

/**
 * 縣市標記的尾巴：從泡泡指回代表點（泡泡被推開之後，看得出指的是哪裡），尖端加一個小圓點。
 * 全部畫在同一張圖、放在所有泡泡下面——每個標記自己畫的話，會壓在先畫的隔壁泡泡上。
 */
export function CountyMarkerTails({
  placements,
  width,
  height,
  color,
}: {
  placements: readonly CountyMarkerPlacement[];
  width: number;
  height: number;
  color: string;
}) {
  const { colors } = useAppTheme();
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={StyleSheet.absoluteFill}>
      <Svg width={width} height={height}>
        {placements.map(({ code, tail }) =>
          tail ? (
            <G key={code} fill={color} stroke={colors.mapStroke}>
              <Polygon points={tail.map((p) => `${p.x},${p.y}`).join(' ')} strokeWidth={1.5} strokeLinejoin="round" />
              <Circle cx={tail[2].x} cy={tail[2].y} r={TAIL_TIP_RADIUS} strokeWidth={1} />
            </G>
          ) : null,
        )}
      </Svg>
    </View>
  );
}

/** 尾巴尖端小圓點的半徑（pt） */
const TAIL_TIP_RADIUS = 2.5;

const styles = StyleSheet.create({
  slot: { position: 'absolute' },
  raised: { zIndex: 1 },
  hit: { width: '100%', height: '100%', alignItems: 'center', justifyContent: 'center' },
  ring: { position: 'absolute', borderWidth: 3 },
  dot: { alignItems: 'center', justifyContent: 'center', borderWidth: 2 },
  bubbleSlot: { position: 'absolute', alignItems: 'center', justifyContent: 'center' },
  bubble: { alignItems: 'center', justifyContent: 'center', borderWidth: COUNTY_MARKER_BORDER },
  bubbleText: { fontSize: COUNTY_MARKER_FONT_SIZE, lineHeight: COUNTY_MARKER_LINE_HEIGHT, textAlign: 'center' },
  innerDot: { width: 9, height: 9, borderRadius: 5 },
});
