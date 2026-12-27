/**
 * 首頁搜尋列下面的兩顆捷徑：「找這週可以擺的地方」（打開找攤位）、「招商中 N 處／最快哪天截止」
 * （打開找攤位、只列招商中的場地）。寫什麼字、並排還是上下排由 src/lib/homeShortcuts.ts 決定。
 *
 * 件數用的就是找攤位「只看招商中」的第一頁：打開首頁多一個約 2 KB 的請求。沒開定位時是同一份快取，按進去不用再等；
 * 開了定位，找攤位照距離排（ADR-0014 補充三十），是另一次查詢，場地還是同一批。
 * 首頁在畫面上才讀：從連結直接打開場地頁時，看不到的首頁也疊在底下；同時最多送 2 個請求（CLAUDE.md §7），
 * 首頁先讀的話場地頁要排在後面等。
 * 讀不到時不另外說：這顆改寫「只看招商中」，照樣可以按；有沒有網路由網路橫幅說（ADR-0016）。
 */
import { useIsFocused, useRouter } from 'expo-router';
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { ListFilter } from '@/components/common/icons';
import { MIN_TOUCH, MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { RECRUITING_UI_FILTERS, toFindFilters } from '@/features/find/filters';
import { useFindVenues } from '@/features/venues/hooks';
import { useAppTheme } from '@/hooks/useAppTheme';
import { useClock } from '@/hooks/useClock';
import { useFontScale } from '@/hooks/useFontScale';
import {
  FIND_SHORTCUT_LABEL,
  FIND_SHORTCUT_TWO_LINES,
  SHORTCUT_GAP,
  SHORTCUT_PADDING,
  homeShortcutLayout,
  recruitingShortcut,
} from '@/lib/homeShortcuts';
import { useFindStore } from '@/store/find';

export function HomeShortcuts() {
  const router = useRouter();
  const { colors } = useAppTheme();
  const { width } = useWindowDimensions();
  const fontScale = useFontScale();
  const now = useClock('day');
  const showRecruiting = useFindStore((s) => s.showRecruiting);
  const focused = useIsFocused();
  const result = useFindVenues(toFindFilters(RECRUITING_UI_FILTERS, { coords: null, now }), { enabled: focused });

  const recruiting = recruitingShortcut(result.data === undefined ? undefined : result.venues, result.hasNextPage, now);
  const layout = homeShortcutLayout(Math.min(width, MaxContentWidth) - Spacing.lg * 2, fontScale);
  const beside = recruiting !== null && layout.beside;

  return (
    <View style={[styles.row, beside ? null : styles.stacked]}>
      <Button
        label={beside && layout.twoLines ? FIND_SHORTCUT_TWO_LINES : FIND_SHORTCUT_LABEL}
        accessibilityLabel={FIND_SHORTCUT_LABEL}
        icon={ListFilter}
        variant="outline"
        style={[styles.shortcut, beside ? styles.flex : null]}
        onPress={() => router.push('/explore')}
        accessibilityHint="開啟找攤位，依星期、距離、攤位費篩選"
      />
      {recruiting ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${recruiting.label}，${recruiting.detail}`}
          accessibilityHint="開啟找攤位，只列招商中的場地"
          onPress={() => {
            showRecruiting();
            router.push('/explore');
          }}
          style={({ pressed }) => [
            styles.shortcut,
            styles.recruiting,
            { borderColor: colors.border, opacity: pressed ? 0.8 : 1 },
            beside ? { minWidth: layout.recruitingWidth } : null,
          ]}>
          <AppText variant="bodyStrong" tabular style={styles.center}>
            {recruiting.label}
          </AppText>
          <AppText variant="caption" color="textSecondary" tabular style={styles.center}>
            {recruiting.detail}
          </AppText>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // 並排時一樣高（alignItems 預設 stretch）
  row: { flexDirection: 'row', gap: SHORTCUT_GAP },
  stacked: { flexDirection: 'column' },
  flex: { flex: 1 },
  // 上下留白比一般按鈕小：右邊那顆固定兩行字，照一般的留白會把地圖往下推
  shortcut: { paddingHorizontal: SHORTCUT_PADDING, paddingVertical: Spacing.xs },
  recruiting: { minHeight: MIN_TOUCH + 4, borderRadius: Radius.md, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  center: { textAlign: 'center' },
});
