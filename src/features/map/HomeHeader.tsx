/**
 * 首頁上半部（地圖模式與清單模式共用）：標題、搜尋入口、找攤位捷徑、營業時段篩選、地圖／清單切換。
 * 清單模式時這一段是 FlashList 的表頭，所以抽成元件，兩種模式長得一樣、切換不跳動。
 */
import { useRouter } from 'expo-router';
import type { ReactElement } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { ListFilter, Search } from '@/components/common/icons';
import { ViewToggle } from '@/components/find/ViewToggle';
import { MapCategoryChips } from '@/components/map/MapCategoryChips';
import { SESSION_TYPE_ORDER } from '@/constants/kinds';
import { MIN_TOUCH, Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import type { FindViewMode } from '@/store/find';
import type { SessionType } from '@/types/domain';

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
  const caption = (
    <AppText
      variant="caption"
      color="textSecondary"
      style={areaFilter ? undefined : styles.flex}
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
        <AppText variant="body" color="textSecondary">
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
          {areaFilter ? <View style={styles.flex}>{areaFilter}</View> : caption}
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
  modeBox: { gap: Spacing.xs },
  modeRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
});
