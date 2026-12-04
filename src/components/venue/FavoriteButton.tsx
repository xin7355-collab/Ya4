/**
 * 收藏按鈕（場地頁底部行動列的一格，VenueActionBar）：加入收藏時 Reanimated 彈跳＋觸覺回饋（「減少動態效果」時不彈跳；
 * 規則在 favoritePressFeedback，DESIGN §7 第 4 項）。
 *
 * APP_SPEC §4.7／ADV-01／ADV-01c（顯示規則見 src/features/favorites/presentation.ts）：
 * - 收藏還在讀取（loading）或讀取失敗（error）時停用。
 * - 讀取失敗的說明與「重試」、寫入失敗或已達上限的短暫訊息（「收藏沒有存成功，請再試一次」）：行動列的一格放不下，
 *   由 FavoriteNotices 顯示在行動列的按鈕列上方（整條寬度）；按鈕狀態由 store 還原。
 * - 匿名使用統計 favorite_added（ADR-0008）：等本機寫入完成、確認還在收藏裡才記（寫入失敗被還原的不算）。
 * - 已收藏時整格填滿深綠底＋打勾圖示＋「已收藏」：狀態不只靠顏色。
 */
import * as Haptics from 'expo-haptics';
import { Platform, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { AppText } from '@/components/common/AppText';
import { Bookmark, BookmarkCheck } from '@/components/common/icons';
import { FontScaleCap } from '@/constants/fontScale';
import { MIN_TOUCH, Spacing } from '@/constants/theme';
import {
  FAVORITE_BOUNCE,
  favoriteButtonView,
  favoritePressFeedback,
  favoritesLoadMessage,
} from '@/features/favorites/presentation';
import { useFavoritesNotice } from '@/features/favorites/useFavoritesNotice';
import { useAppTheme } from '@/hooks/useAppTheme';
import { trackFavoriteAdded } from '@/services/analytics';
import { useFavoritesStatus, useFavoritesStore, useIsFavorite, type FavoriteVenue } from '@/store/favorites';

import { actionBarStyles } from './actionBarStyles';
import { FavoritesNoticeText } from './FavoritesNoticeText';

export function FavoriteButton({
  venue,
  style,
}: {
  venue: Omit<FavoriteVenue, 'addedAt'>;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useAppTheme();
  const isFav = useIsFavorite(venue.id);
  const status = useFavoritesStatus();
  const toggle = useFavoritesStore((s) => s.toggle);
  const flushWrites = useFavoritesStore((s) => s.flush);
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
    // 加入收藏才彈跳（減少動態效果時不跳）＋success 觸覺；取消收藏只換圖示＋輕觸覺（DESIGN §7 第 4 項）
    const feedback = favoritePressFeedback(nowFav, reduceMotion);
    if (Platform.OS !== 'web') {
      const haptic =
        feedback.haptic === 'success'
          ? Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
          : Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      haptic.catch(() => undefined);
    }
    if (feedback.bounce) {
      // 用 .set() 而不是直接指定 .value：React Compiler 的規則（react-hooks/immutability）把 Hook 回傳值視為不可變，
      // 在事件處理函式裡改 `scale.value` 會被判成錯誤；Reanimated 4 為此提供 set()，行為相同（也接受動畫）。
      // reduceMotion: System（DESIGN §7）：萬一上面的判斷漏了，系統開著「減少動態效果」時 Reanimated 也會直接跳到終點、不播放
      const motion = { reduceMotion: ReduceMotion.System };
      scale.set(
        withSequence(
          withTiming(FAVORITE_BOUNCE.peakScale, { duration: FAVORITE_BOUNCE.upMs, ...motion }),
          withSpring(1, { damping: FAVORITE_BOUNCE.damping, stiffness: FAVORITE_BOUNCE.stiffness, ...motion }),
        ),
      );
    }
  };

  const Icon = isFav ? BookmarkCheck : Bookmark;
  const fg = isFav ? colors.onSecondary : colors.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: isFav, disabled: view.disabled, busy: view.busy }}
      // react-native-web 不讀 accessibilityState；disabled 會由 Pressable 輸出 aria-disabled，busy 要自己給
      aria-busy={view.busy}
      accessibilityLabel={view.accessibilityLabel}
      disabled={view.disabled}
      onPress={onPress}
      style={({ pressed }) => [
        actionBarStyles.button,
        {
          backgroundColor: isFav ? colors.secondary : pressed ? colors.surfaceMuted : 'transparent',
          opacity: view.disabled ? 0.5 : pressed && isFav ? 0.85 : 1,
        },
        style,
      ]}>
      <Animated.View style={animatedStyle}>
        <Icon size={22} color={fg} />
      </Animated.View>
      <AppText variant="captionStrong" color={fg} maxFontSizeMultiplier={FontScaleCap.actionBar}>
        {view.text}
      </AppText>
    </Pressable>
  );
}

/**
 * 收藏的提示（行動列的按鈕列上方）：讀取失敗的固定說明＋「重試」、這一次操作的短暫訊息。都沒有時不佔位置。
 * 短暫訊息只有在前景的畫面會取用（useFavoritesNotice）；同一個畫面只能放一個 FavoriteNotices。
 */
export function FavoriteNotices({ style }: { style?: StyleProp<ViewStyle> }) {
  const status = useFavoritesStatus();
  const hydrate = useFavoritesStore((s) => s.hydrate);
  const flash = useFavoritesNotice();
  const loadMessage = favoritesLoadMessage(status);
  if (!loadMessage && !flash) return null;
  return (
    <View style={[styles.wrap, style]}>
      {loadMessage ? (
        <View style={styles.statusRow}>
          <AppText variant="caption" color="textSecondary" style={styles.flexShrink}>
            {loadMessage}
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
  statusRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: Spacing.sm },
  flexShrink: { flexShrink: 1 },
  retry: { minHeight: MIN_TOUCH, justifyContent: 'center' },
});
