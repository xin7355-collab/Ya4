/**
 * 載入中骨架（Reanimated 呼吸動畫；「減少動態效果」開啟時不動）。
 */
import { useEffect } from 'react';
import { StyleSheet, View, type DimensionValue } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { Motion, Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';

export function SkeletonBlock({ height = 16, width = '100%' }: { height?: number; width?: DimensionValue }) {
  const { colors } = useAppTheme();
  const reduceMotion = useReducedMotion();
  const opacity = useSharedValue(1);
  useEffect(() => {
    if (reduceMotion) return;
    // DESIGN §7：opacity 1↔0.55，單程 900ms，Easing.inOut(Easing.quad)
    opacity.value = withRepeat(
      withTiming(0.55, { duration: Motion.skeleton, easing: Easing.inOut(Easing.quad) }),
      -1,
      true,
    );
  }, [opacity, reduceMotion]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return (
    <Animated.View
      style={[{ height, width, backgroundColor: colors.skeleton, borderRadius: Radius.sm }, style]}
    />
  );
}

/** 清單骨架：rows 列卡片 */
export function ListSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <View style={styles.list} accessibilityLabel="載入中" accessibilityRole="progressbar">
      {Array.from({ length: rows }, (_, i) => (
        <View key={i} style={styles.item}>
          <SkeletonBlock height={20} width="70%" />
          <SkeletonBlock height={14} width="45%" />
          <SkeletonBlock height={14} width="85%" />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: Spacing.md },
  item: { gap: Spacing.sm, paddingVertical: Spacing.sm },
});
