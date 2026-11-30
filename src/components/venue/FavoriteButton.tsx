/**
 * 收藏按鈕：Reanimated 彈跳＋觸覺回饋（「減少動態效果」時不彈跳）。
 */
import * as Haptics from 'expo-haptics';
import {
  Bookmark,
  BookmarkCheck,
} from '@/components/common/icons';
import { Platform, Pressable, StyleSheet } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { AppText } from '@/components/common/AppText';
import { MIN_TOUCH, Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { useFavoritesStore, useIsFavorite, type FavoriteVenue } from '@/store/favorites';

export function FavoriteButton({ venue }: { venue: Omit<FavoriteVenue, 'addedAt'> }) {
  const { colors } = useAppTheme();
  const isFav = useIsFavorite(venue.id);
  const toggle = useFavoritesStore((s) => s.toggle);
  const reduceMotion = useReducedMotion();
  const scale = useSharedValue(1);
  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  const onPress = () => {
    const nowFav = toggle(venue);
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(nowFav ? Haptics.ImpactFeedbackStyle.Medium : Haptics.ImpactFeedbackStyle.Light).catch(
        () => undefined,
      );
    }
    if (!reduceMotion) {
      scale.value = withSequence(withTiming(1.25, { duration: 110 }), withSpring(1, { damping: 8, stiffness: 220 }));
    }
  };

  const Icon = isFav ? BookmarkCheck : Bookmark;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: isFav }}
      accessibilityLabel={isFav ? '取消收藏' : '加入收藏'}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: isFav ? colors.secondary : colors.card,
          borderColor: isFav ? colors.secondary : colors.border,
          opacity: pressed ? 0.85 : 1,
        },
      ]}>
      <Animated.View style={animatedStyle}>
        <Icon size={22} color={isFav ? colors.onSecondary : colors.text} />
      </Animated.View>
      <AppText variant="bodyStrong" color={isFav ? colors.onSecondary : colors.text}>
        {isFav ? '已收藏' : '收藏'}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: MIN_TOUCH + 4,
    paddingHorizontal: Spacing.lg,
    borderRadius: Radius.md,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.sm,
  },
});
