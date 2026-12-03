/**
 * 「確認資料仍正確」清單的一筆：整列可點（勾選框角色，VoiceOver 唸「已勾選／未勾選」）。
 * 已勾選＝SquareCheck 圖示＋深綠外框，未勾選＝Square 圖示＋一般外框：不只靠顏色區分（DESIGN §5）。
 * 外框寬度固定 2，勾選時版面不跳動。內容照公開頁的寫法，費用一項一行（確認的是每一項都沒變）。
 */
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Square, SquareCheck } from '@/components/common/icons';
import { MIN_TOUCH, Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import type { ConfirmItem } from '@/lib/confirmFacts';

interface Props {
  item: ConfirmItem;
  checked: boolean;
  /** 送出中不能改勾選 */
  disabled?: boolean;
  onToggle: () => void;
}

export function ConfirmFactItem({ item, checked, disabled = false, onToggle }: Props) {
  const { colors } = useAppTheme();
  const Icon = checked ? SquareCheck : Square;
  const a11y = [item.title, item.badge, ...item.lines, item.verified].filter(Boolean).join('，');
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked, disabled }}
      // react-native-web 0.21 不把 accessibilityState 轉成 aria-*（MapMarkers 同樣處理）；iOS 兩個都讀得到
      aria-checked={checked}
      accessibilityLabel={a11y}
      disabled={disabled}
      onPress={onToggle}
      style={({ pressed }) => [
        styles.item,
        {
          backgroundColor: colors.card,
          borderColor: checked ? colors.secondary : colors.border,
          opacity: disabled ? 0.6 : pressed ? 0.75 : 1,
        },
      ]}>
      <Icon size={24} color={checked ? colors.secondary : colors.textSecondary} />
      <View style={styles.body}>
        <View style={styles.titleRow}>
          <AppText variant="bodyStrong" style={styles.flex}>
            {item.title}
          </AppText>
          {item.badge ? (
            <AppText variant="caption" color="textSecondary">
              {item.badge}
            </AppText>
          ) : null}
        </View>
        {item.lines.map((line, i) => (
          <AppText key={`${i}:${line}`} variant="body" tabular>
            {line}
          </AppText>
        ))}
        <AppText variant="caption" color={item.stale ? 'warningText' : 'textSecondary'}>
          {item.verified}
        </AppText>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  item: {
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.md,
    padding: Spacing.md,
    borderRadius: Radius.md,
    borderWidth: 2,
  },
  body: { flex: 1, gap: Spacing.xs },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  flex: { flex: 1 },
});
