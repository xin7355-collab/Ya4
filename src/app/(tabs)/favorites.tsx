/**
 * 收藏：本機保存（原生 SQLite favorites 表一個場地一列、網頁 localStorage；ADR-0009）。P1b 登入後同步到雲端。
 *
 * 讀取失敗時顯示「收藏讀取失敗＋重試」，不顯示「還沒有收藏」（ADV-01：收藏只存在這支手機，不能讓人以為不見了）。
 * 移除失敗時短暫顯示「收藏沒有存成功，請再試一次」，清單由 store 還原（APP_SPEC §4.7）。
 *
 * 最新營業狀態（APP_SPEC §4.7）：依收藏 id 批次查（useFavoriteStatuses）；暫停營業標示、已歇業與已下架
 * 標示並變灰，都可以直接移除。查不到的不標（不會把「沒查到」說成已下架），有幾個沒讀到就說幾個，附「重新讀取」。
 */
import { useRouter } from 'expo-router';
import {
  Bookmark,
  Trash2,
} from '@/components/common/icons';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { DemoBadge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { ListRow } from '@/components/common/ListRow';
import { Screen } from '@/components/common/Screen';
import { ListSkeleton } from '@/components/common/Skeleton';
import { EmptyState, ErrorState } from '@/components/common/StateViews';
import { FavoritesNoticeText } from '@/components/venue/FavoritesNoticeText';
import { VenueAvailabilityBadge } from '@/components/venue/VenueAvailabilityBadge';
import {
  FAVORITES_EMPTY_MESSAGE,
  FAVORITES_MESSAGES,
  FAVORITES_STORAGE_NOTE,
  FAVORITES_STORAGE_NOTE_WEB,
} from '@/constants/favorites';
import { MIN_TOUCH, Spacing } from '@/constants/theme';
import { favoritesScreenView } from '@/features/favorites/presentation';
import { useFavoritesNotice } from '@/features/favorites/useFavoritesNotice';
import { useFavoriteStatuses } from '@/features/favorites/useFavoriteStatuses';
import { useAppTheme } from '@/hooks/useAppTheme';
import {
  favoriteAvailability,
  favoriteAvailabilityLabel,
  favoriteBadgeStatus,
  favoriteStatusFailureText,
  isFavoriteDimmed,
} from '@/lib/venueStatus';
import { noteVenueSource } from '@/services/analytics';
import { dataMode } from '@/services/repositories';
import { useFavoritesStatus, useFavoritesStore } from '@/store/favorites';

export default function FavoritesScreen() {
  const router = useRouter();
  const { colors } = useAppTheme();
  const items = useFavoritesStore((s) => s.items);
  const remove = useFavoritesStore((s) => s.remove);
  const hydrate = useFavoritesStore((s) => s.hydrate);
  const status = useFavoritesStatus();
  const flash = useFavoritesNotice();
  const view = favoritesScreenView(status, items.length);
  const venueStatuses = useFavoriteStatuses(items.map((f) => f.id));
  const statusFailure = favoriteStatusFailureText(venueStatuses.failed);

  return (
    <Screen edges={['top']}>
      <AppText variant="display" accessibilityRole="header" style={styles.title}>
        收藏
      </AppText>
      <AppText variant="caption" color="textSecondary">
        {dataMode === 'files' ? FAVORITES_STORAGE_NOTE_WEB : FAVORITES_STORAGE_NOTE}
      </AppText>
      {flash ? (
        <View style={styles.flash}>
          <FavoritesNoticeText key={flash.key} flash={flash} />
        </View>
      ) : null}
      {view === 'error' ? (
        <ErrorState
          title="收藏讀取失敗"
          message={FAVORITES_MESSAGES.load_failed}
          retryLabel="重試"
          onRetry={() => void hydrate()}
        />
      ) : view === 'loading' ? (
        <ListSkeleton rows={3} />
      ) : view === 'empty' ? (
        <EmptyState
          icon={Bookmark}
          title="還沒有收藏"
          message={FAVORITES_EMPTY_MESSAGE}
          action={<Button label="去找攤位" variant="outline" onPress={() => router.push('/explore')} />}
        />
      ) : (
        <View>
          {statusFailure ? (
            <View style={styles.statusFailure}>
              <AppText variant="caption" color="textSecondary">
                {statusFailure}
              </AppText>
              <Button
                label={venueStatuses.isFetching ? '讀取中…' : '重新讀取'}
                variant="outline"
                disabled={venueStatuses.isFetching}
                onPress={() => void venueStatuses.refetch()}
              />
            </View>
          ) : null}
          {items.map((f) => {
            const availability = favoriteAvailability(f.id, venueStatuses.lookup);
            const badge = favoriteBadgeStatus(availability);
            const label = favoriteAvailabilityLabel(availability);
            const area = `${f.countyName}${f.districtName}`;
            return (
              <View key={f.id} style={styles.row}>
                <View style={styles.flex}>
                  <ListRow
                    title={f.name}
                    subtitle={area}
                    dimmed={isFavoriteDimmed(availability)}
                    footer={badge ? <VenueAvailabilityBadge availability={badge} /> : undefined}
                    // 有狀態時把狀態念在名稱後面（VoiceOver 先知道「已歇業」再決定要不要打開）
                    accessibilityLabel={label ? `${f.name}，${label}，${area}` : undefined}
                    right={f.isDemo ? <DemoBadge /> : undefined}
                    onPress={() => {
                      noteVenueSource(f.id, 'favorites');
                      router.push({ pathname: '/venue/[id]', params: { id: f.id } });
                    }}
                  />
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`移除收藏：${f.name}`}
                  onPress={() => remove(f.id)}
                  style={styles.remove}>
                  <Trash2 size={20} color={colors.textSecondary} />
                </Pressable>
              </View>
            );
          })}
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { paddingTop: Spacing.sm },
  flash: { paddingTop: Spacing.sm },
  statusFailure: { gap: Spacing.xs, paddingVertical: Spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center' },
  flex: { flex: 1 },
  remove: { width: MIN_TOUCH, height: MIN_TOUCH, alignItems: 'center', justifyContent: 'center' },
});
