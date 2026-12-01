/**
 * 收藏按鈕：Reanimated 彈跳＋觸覺回饋（「減少動態效果」時不彈跳）。
 *
 * APP_SPEC §4.7／ADV-01／ADV-01c（顯示規則見 src/features/favorites/presentation.ts）：
 * - 收藏還在讀取（loading）或讀取失敗（error）時停用；讀取失敗時下方顯示說明與「重試」（重新讀取）。
 * - 寫入失敗、已達上限：在按鈕下方短暫顯示訊息（「收藏沒有存成功，請再試一次」），按鈕狀態由 store 還原。
 * - 匿名使用統計 favorite_added（ADR-0008）：等本機寫入完成、確認還在收藏裡才記（寫入失敗被還原的不算）。
 */
import * as Haptics from 'expo-haptics';
import {
  Bookmark,
  BookmarkCheck,
} from '@/components/common/icons';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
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
import { favoriteButtonView } from '@/features/favorites/presentation';
import { useFavoritesNotice } from '@/features/favorites/useFavoritesNotice';
import { useAppTheme } from '@/hooks/useAppTheme';
import { trackFavoriteAdded } from '@/services/analytics';
import { useFavoritesStatus, useFavoritesStore, useIsFavorite, type FavoriteVenue } from '@/store/favorites';

import { FavoritesNoticeText } from './FavoritesNoticeText';

export function FavoriteButton({ venue }: { venue: Omit<FavoriteVenue, 'addedAt'> }) {
  const { colors } = useAppTheme();
  const isFav = useIsFavorite(venue.id);
  const status = useFavoritesStatus();
  const toggle = useFavoritesStore((s) => s.toggle);
  const hydrate = useFavoritesStore((s) => s.hydrate);
  const flushWrites = useFavoritesStore((s) => s.flush);
  const flash = useFavoritesNotice();
  const view = favoriteButtonView(status, isFav);
  const reduceMotion = useReducedMotion();
  const scale = useSharedValue(1);
  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  const onPress = () => {
    const nowFav = toggle(venue);
    if (nowFav) {
      // 寫入失敗時 store 會把這筆撤掉：等寫完再確認一次
      void flushWrites().then(() => {
        if (useFavoritesStore.getState().items.some((f) => f.id === venue.id)) trackFavoriteAdded(venue.id);
      });
    }
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(nowFav ? Haptics.ImpactFeedbackStyle.Medium : Haptics.ImpactFeedbackStyle.Light).catch(
        () => undefined,
      );
    }
    if (!reduceMotion) {
      // 用 .set() 而不是直接指定 .value：React Compiler 的規則（react-hooks/immutability）把 Hook 回傳值視為不可變，
      // 在事件處理函式裡改 `scale.value` 會被判成錯誤；Reanimated 4 為此提供 set()，行為相同（也接受動畫）。
      scale.set(withSequence(withTiming(1.25, { duration: 110 }), withSpring(1, { damping: 8, stiffness: 220 })));
    }
  };

  const Icon = isFav ? BookmarkCheck : Bookmark;
  return (
    <View style={styles.wrap}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected: isFav, disabled: view.disabled, busy: view.busy }}
        // react-native-web 不讀 accessibilityState；disabled 會由 Pressable 輸出 aria-disabled，busy 要自己給
        aria-busy={view.busy}
        accessibilityLabel={view.accessibilityLabel}
        disabled={view.disabled}
        onPress={onPress}
        style={({ pressed }) => [
          styles.button,
          {
            backgroundColor: isFav ? colors.secondary : colors.card,
            borderColor: isFav ? colors.secondary : colors.border,
            opacity: view.disabled ? 0.5 : pressed ? 0.85 : 1,
          },
        ]}>
        <Animated.View style={animatedStyle}>
          <Icon size={22} color={isFav ? colors.onSecondary : colors.text} />
        </Animated.View>
        <AppText variant="bodyStrong" color={isFav ? colors.onSecondary : colors.text}>
          {view.text}
        </AppText>
      </Pressable>
      {view.statusMessage ? (
        <View style={styles.statusRow}>
          <AppText variant="caption" color="textSecondary" style={styles.flexShrink}>
            {view.statusMessage}
          </AppText>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="重試讀取收藏"
            onPress={() => void hydrate()}
            hitSlop={8}
            style={styles.retry}>
            <AppText variant="captionStrong" color="tint">
              重試
            </AppText>
          </Pressable>
        </View>
      ) : null}
      {flash ? <FavoritesNoticeText key={flash.key} flash={flash} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: Spacing.xs },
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
  statusRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: Spacing.sm },
  flexShrink: { flexShrink: 1 },
  retry: { minHeight: MIN_TOUCH, justifyContent: 'center' },
});
