/**
 * 收藏：本機保存（Zustand persist → SQLite kv）。P1b 登入後同步到雲端。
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
import { EmptyState } from '@/components/common/StateViews';
import { MIN_TOUCH, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { useFavoritesStore } from '@/store/favorites';

export default function FavoritesScreen() {
  const router = useRouter();
  const { colors } = useAppTheme();
  const items = useFavoritesStore((s) => s.items);
  const remove = useFavoritesStore((s) => s.remove);

  return (
    <Screen edges={['top']}>
      <AppText variant="display" accessibilityRole="header" style={styles.title}>
        收藏
      </AppText>
      <AppText variant="caption" color="textSecondary">
        收藏只存在這支手機上；登入功能推出後可同步。
      </AppText>
      {items.length === 0 ? (
        <EmptyState
          icon={Bookmark}
          title="還沒有收藏"
          message="在場地頁按「收藏」，之後就能從這裡快速打開。"
          action={<Button label="去地圖找場地" variant="outline" onPress={() => router.push('/')} />}
        />
      ) : (
        <View>
          {items.map((f) => (
            <View key={f.id} style={styles.row}>
              <View style={styles.flex}>
                <ListRow
                  title={f.name}
                  subtitle={`${f.countyName}${f.districtName}`}
                  right={f.isDemo ? <DemoBadge /> : undefined}
                  onPress={() => router.push({ pathname: '/venue/[id]', params: { id: f.id } })}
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
          ))}
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { paddingTop: Spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center' },
  flex: { flex: 1 },
  remove: { width: MIN_TOUCH, height: MIN_TOUCH, alignItems: 'center', justifyContent: 'center' },
});
