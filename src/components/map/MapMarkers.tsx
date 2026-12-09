/**
 * 地圖標記（疊在 SVG 地圖上的 RN 元件，不畫在 SVG 裡）：
 * - 觸控目標固定 44×44pt（透明），視覺圓點較小、置中；呼叫端負責標記之間不重疊（mapMarkers.ts 群聚）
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

import { AppText } from '@/components/common/AppText';
import type { LucideIcon } from '@/components/common/icons';
import { FontScaleCap } from '@/constants/fontScale';
import { MIN_TOUCH, Motion } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';

export const MARKER_HIT = MIN_TOUCH;
/** 單一場地圓點直徑（pt） */
export const VENUE_DOT = 26;
/** 群聚圓直徑（pt） */
export const CLUSTER_DOT = 32;
/** 縣市標記泡泡高度與尾巴長度（pt） */
export const COUNTY_BUBBLE = 28;
export const COUNTY_TAIL = 6;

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
  /** 觸控目標中心（相對地圖元件左上角，pt） */
  x: number;
  y: number;
  accessibilityLabel: string;
  accessibilityHint?: string;
  selected?: boolean;
  onPress: () => void;
  /** 依聚焦／選取狀態畫視覺 */
  children: (state: { focused: boolean }) => ReactNode;
  testID?: string;
}

/** 44pt 透明觸控目標＋彈出動畫；視覺由 children 畫在中心 */
function MarkerButton({ x, y, accessibilityLabel, accessibilityHint, selected = false, onPress, children, testID }: MarkerButtonProps) {
  const pop = usePopIn();
  const [focused, setFocused] = useState(false);
  return (
    <Animated.View pointerEvents="box-none" style={[styles.slot, { left: x - MARKER_HIT / 2, top: y - MARKER_HIT / 2 }, pop]}>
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
 */
function Ring({ size, visible }: { size: number; visible: boolean }) {
  const { colors } = useAppTheme();
  if (!visible) return null;
  const inner = size + 10;
  const outer = inner + 6;
  return (
    <>
      <View
        pointerEvents="none"
        style={[styles.ring, { width: outer, height: outer, borderRadius: outer / 2, borderColor: colors.mapStroke }]}
      />
      <View
        pointerEvents="none"
        style={[styles.ring, { width: inner, height: inner, borderRadius: inner / 2, borderColor: colors.text }]}
      />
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
      x={x}
      y={y}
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
  return (
    <MarkerButton
      x={x}
      y={y}
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      selected={selected}
      onPress={onPress}>
      {({ focused }) => (
        <>
          <Ring size={CLUSTER_DOT} visible={focused || selected} />
          <View
            style={[
              styles.dot,
              {
                width: CLUSTER_DOT,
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
  /** 泡泡尾巴尖端（指向縣市標籤上緣，pt） */
  tipX: number;
  tipY: number;
  /** 顯示的數字；null 只畫圓點 */
  badge: number | null;
  background: string;
  foreground: string;
  accessibilityLabel: string;
  selected: boolean;
  onPress: () => void;
}

/** 全台圖的縣市彙總標記：泡泡（件數或圓點）＋向下的尾巴，放在縣市名稱正上方、不蓋住名稱 */
export function CountyMarker({ tipX, tipY, badge, background, foreground, accessibilityLabel, selected, onPress }: CountyMarkerProps) {
  const { colors } = useAppTheme();
  const centerY = tipY - COUNTY_TAIL - COUNTY_BUBBLE / 2;
  return (
    <MarkerButton
      x={tipX}
      y={centerY}
      accessibilityLabel={accessibilityLabel}
      accessibilityHint="開啟縣市摘要卡"
      selected={selected}
      onPress={onPress}>
      {({ focused }) => (
        <>
          <Ring size={COUNTY_BUBBLE} visible={focused || selected} />
          <View style={styles.bubbleWrap}>
            <View
              style={[
                styles.bubble,
                {
                  minWidth: COUNTY_BUBBLE,
                  height: COUNTY_BUBBLE,
                  borderRadius: COUNTY_BUBBLE / 2,
                  backgroundColor: background,
                  borderColor: colors.mapStroke,
                  transform: [{ scale: selected ? 1.12 : 1 }],
                },
              ]}>
              {badge != null ? (
                <AppText variant="captionStrong" color={foreground} tabular maxFontSizeMultiplier={FontScaleCap.mapMarker}>
                  {badge}
                </AppText>
              ) : (
                <View style={[styles.innerDot, { backgroundColor: foreground }]} />
              )}
            </View>
            <View style={[styles.tail, { backgroundColor: background, borderColor: colors.mapStroke }]} />
          </View>
        </>
      )}
    </MarkerButton>
  );
}

const styles = StyleSheet.create({
  slot: { position: 'absolute', width: MARKER_HIT, height: MARKER_HIT },
  hit: { width: MARKER_HIT, height: MARKER_HIT, alignItems: 'center', justifyContent: 'center' },
  ring: { position: 'absolute', borderWidth: 3 },
  dot: { alignItems: 'center', justifyContent: 'center', borderWidth: 2 },
  bubbleWrap: { alignItems: 'center' },
  bubble: { alignItems: 'center', justifyContent: 'center', borderWidth: 2, paddingHorizontal: 6, zIndex: 1 },
  innerDot: { width: 9, height: 9, borderRadius: 5 },
  tail: {
    position: 'absolute',
    bottom: -COUNTY_TAIL + 1,
    width: 10,
    height: 10,
    borderRightWidth: 2,
    borderBottomWidth: 2,
    transform: [{ rotate: '45deg' }],
  },
});
