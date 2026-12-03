/**
 * 待更新清單的一列：場地名稱、行政區與代碼、哪一筆要確認（類別＋內容）、多久沒確認；
 * 攤販在場地頁已經看到「資料可能過時」的那幾筆另外用警示色標出（先處理）。
 * 整列可點（進場地管理頁），觸控高度 ≥ 44pt；讀螢幕一次唸完整列。
 * 這裡不能直接確認：要在場地管理頁看過內容再按「確認資料仍正確」（確認畫面不預設勾選，避免沒看就全確認）。
 */
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { ChevronRight } from '@/components/common/icons';
import { revealOnFocus } from '@/components/common/revealOnFocus';
import { CODE_TEXT, MIN_TOUCH, Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { staleRowText, type StaleFactItem } from '@/lib/adminStaleFacts';

interface Props {
  item: StaleFactItem;
  /** 算「幾天前確認」用的現在時間：整個清單用同一個，跨午夜時各列的天數才不會不一致 */
  now: Date;
  onPress: () => void;
}

export function StaleFactRow({ item, now, onPress }: Props) {
  const { colors } = useAppTheme();
  const t = staleRowText(item, now);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t.a11y}
      accessibilityHint="打開場地管理頁"
      onPress={onPress}
      onFocus={revealOnFocus}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: colors.card, borderColor: colors.border, opacity: pressed ? 0.75 : 1 },
      ]}>
      <View style={styles.texts}>
        <AppText variant="bodyStrong" numberOfLines={2}>
          {t.venue}
        </AppText>
        <AppText variant="caption" color="textSecondary" style={CODE_TEXT}>
          {t.meta}
        </AppText>
        <AppText variant="body">{t.fact}</AppText>
        <AppText variant="caption" color="textSecondary" tabular>
          {t.age}
        </AppText>
        {t.publicNote ? (
          <AppText variant="captionStrong" color="warningText">
            {t.publicNote}
          </AppText>
        ) : null}
      </View>
      <ChevronRight size={20} color={colors.textSecondary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.md,
    borderRadius: Radius.md,
    borderWidth: 1,
  },
  texts: { flex: 1, gap: Spacing.xs },
});
