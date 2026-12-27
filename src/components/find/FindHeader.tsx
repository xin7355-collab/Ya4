/**
 * 找攤位最上面那一塊（APP_SPEC §4.5）：標題、「我要賣什麼」、範圍與筆數、有幾個場地因為沒有資料不會出現。
 *
 * 放在清單最上面、跟著清單一起捲（地圖模式放在地圖上面，高度有上限、超過就在裡面捲）。
 * 不能固定在清單上面：iPhone 字體調到最大（輔助字級約 3.6 倍）時這一塊比整個螢幕還高，清單會剩不到一張卡片，
 * 地圖模式更會把「清單／地圖」切換鈕推到畫面外、切不回來（2026-12-27 以前就是這樣）。
 */
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { ClipboardList } from '@/components/common/icons';
import { DEMO_NOTICE } from '@/constants/attribution';
import { MIN_TOUCH, MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';

interface Props {
  /** 例：「全台・能報名、有攤位費的優先・已顯示 20 筆（還有更多）」 */
  statusText: string;
  /** 一種一行：春節提醒（src/lib/newYear.ts）、有幾個場地沒有那種資料不會出現（src/lib/coverage.ts） */
  notes: readonly string[];
  /** 正式資料裡混到示意場地時才出現（示意模式由橫幅說過一次） */
  showDemoNotice: boolean;
  /** 手上是上一次的結果、新的還在路上 */
  updating: boolean;
  onOpenStallItems: () => void;
  /** 狀態文字下面的按鈕（只看招商中時的「分享招商清單」） */
  action?: ReactNode;
}

export function FindHeader({ statusText, notes, showDemoNotice, updating, onOpenStallItems, action }: Props) {
  const { colors } = useAppTheme();
  return (
    <View style={styles.wrap}>
      <View style={styles.titleRow}>
        <View style={styles.titleText}>
          <AppText variant="display" accessibilityRole="header">
            找攤位
          </AppText>
          <AppText variant="caption" color="textSecondary">
            依縣市、星期、攤位費與招商狀態篩選
          </AppText>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityHint="輸入要賣的東西，查各場地的攤位清冊上有沒有人賣"
          onPress={onOpenStallItems}
          style={({ pressed }) => [
            styles.sellButton,
            { backgroundColor: colors.card, borderColor: colors.border, opacity: pressed ? 0.75 : 1 },
          ]}>
          <ClipboardList size={18} color={colors.text} />
          <AppText variant="captionStrong" style={styles.sellLabel}>
            我要賣什麼
          </AppText>
        </Pressable>
      </View>

      <AppText variant="caption" color="textSecondary" tabular accessibilityLiveRegion="polite">
        {statusText}
      </AppText>
      {action}
      {notes.map((n) => (
        <AppText key={n} variant="caption" color="textSecondary" tabular>
          {n}
        </AppText>
      ))}
      {showDemoNotice ? (
        <View style={[styles.notice, { backgroundColor: colors.warningBg }]}>
          <AppText variant="caption" color="warningText">
            {DEMO_NOTICE}
          </AppText>
        </View>
      ) : null}
      {updating ? (
        <AppText variant="caption" color="textSecondary">
          更新中…
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: Spacing.sm, paddingVertical: Spacing.sm, maxWidth: MaxContentWidth, width: '100%', alignSelf: 'center' },
  // 字放大（輔助字級）時「我要賣什麼」換到標題下一行，不擠扁標題（不設字級上限：DESIGN §3.1）
  titleRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: Spacing.sm },
  titleText: { flexGrow: 1, flexShrink: 1, flexBasis: 150 },
  sellButton: {
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs + 2,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.pill,
    borderWidth: 1,
  },
  // 最大字級在 320pt 寬時按鈕放不下一行：字換行，不撐出畫面
  sellLabel: { flexShrink: 1 },
  notice: { borderRadius: Radius.sm, padding: Spacing.md },
});
