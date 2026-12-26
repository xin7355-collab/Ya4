/**
 * 首頁上半部（地圖模式與清單模式共用）：標題、搜尋入口、找攤位捷徑、營業時段篩選、地圖／清單切換。
 * 清單模式時這一段是 FlashList 的表頭，所以抽成元件，兩種模式長得一樣、切換不跳動。
 */
import { useRouter } from 'expo-router';
import type { ReactElement } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { ListFilter, Search } from '@/components/common/icons';
import { ViewToggle } from '@/components/find/ViewToggle';
import { MapCategoryChips } from '@/components/map/MapCategoryChips';
import { SESSION_TYPE_ORDER } from '@/constants/kinds';
import { MIN_TOUCH, MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import type { FindViewMode } from '@/store/find';
import type { SessionType } from '@/types/domain';

/**
 * 地圖模式的說明和「清單／地圖」並排時，左右留白、間距與切換鈕一共佔多寬：一般字級最多約 206pt，
 * 開了輔助字級（切換鈕放大到 1.5 倍）是 214pt。說明分到的寬度比扣掉 210 還少就換到下一行，
 * 不然一行只剩兩三個字、折成十幾行，把地圖推到畫面外。
 */
const BESIDE_CAPTION = 210;

interface HomeHeaderProps {
  mode: FindViewMode;
  onModeChange: (m: FindViewMode) => void;
  category: SessionType | null;
  onCategoryChange: (c: SessionType | null) => void;
  /** 切換列左側的說明（例：「地圖標記：有收錄夜市的縣市」） */
  modeCaption: string;
  /** 選了時段時，切換列下面一行：有幾個場地還不知道是哪一類、沒算進來；null＝不寫 */
  coverageNote: string | null;
  /** 清單模式的縣市篩選：放在切換列左側，說明改寫在下面整行（不另外多一列，第一張卡片才不會被推出畫面） */
  areaFilter?: ReactElement;
}

export function HomeHeader({
  mode,
  onModeChange,
  category,
  onCategoryChange,
  modeCaption,
  coverageNote,
  areaFilter,
}: HomeHeaderProps) {
  const router = useRouter();
  const { colors } = useAppTheme();
  const { width } = useWindowDimensions();
  const caption = (
    <AppText
      variant="caption"
      color="textSecondary"
      style={areaFilter ? undefined : [styles.flex, { minWidth: Math.min(width, MaxContentWidth) - BESIDE_CAPTION }]}
      accessibilityLiveRegion="polite">
      {modeCaption}
    </AppText>
  );
  return (
    <View style={styles.wrap}>
      <View style={styles.header}>
        <View style={styles.flex}>
          <AppText variant="display" accessibilityRole="header">
            攤販人生
          </AppText>
          <AppText variant="caption" color="textSecondary">
            Vendor Life Taiwan・找下一個擺攤的好地方
          </AppText>
        </View>
      </View>

      <Pressable
        accessibilityRole="search"
        accessibilityLabel="搜尋縣市、鄉鎮市區或市場名稱"
        accessibilityHint="開啟搜尋畫面"
        onPress={() => router.push('/search')}
        style={({ pressed }) => [
          styles.search,
          { backgroundColor: colors.card, borderColor: colors.border, opacity: pressed ? 0.8 : 1 },
        ]}>
        <Search size={20} color={colors.textSecondary} />
        <AppText variant="body" color="textSecondary" style={styles.searchText}>
          搜尋縣市、鄉鎮、市場名稱
        </AppText>
      </Pressable>

      <Button
        label="找這週可以擺的地方"
        icon={ListFilter}
        variant="outline"
        onPress={() => router.push('/explore')}
        accessibilityHint="開啟找攤位，依星期、距離、攤位費篩選"
      />

      <MapCategoryChips
        options={SESSION_TYPE_ORDER}
        selected={category}
        onChange={onCategoryChange}
        accessibilityLabel="營業時段篩選"
        hintTemplate="地圖標記與清單只顯示有{分類}的場地"
      />

      <View style={styles.modeBox}>
        <View style={styles.modeRow}>
          {areaFilter ?? caption}
          <ViewToggle mode={mode} onChange={onModeChange} />
        </View>
        {areaFilter ? caption : null}
        {/* 放在切換列下面整行寬：和說明擠在切換鈕左邊會折成四、五行 */}
        {coverageNote ? (
          <AppText variant="caption" color="textSecondary" tabular>
            {coverageNote}
          </AppText>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: Spacing.lg },
  header: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, paddingTop: Spacing.sm },
  flex: { flex: 1 },
  search: {
    minHeight: MIN_TOUCH + 4,
    borderRadius: Radius.md,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.md,
  },
  // 字放大時換行，不跑出搜尋框
  searchText: { flexShrink: 1 },
  modeBox: { gap: Spacing.xs },
  // 字放到最大、螢幕又窄時一行放不下：切換鈕換到下一行，不疊在縣市上面
  modeRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.sm },
});
