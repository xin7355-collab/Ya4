/**
 * 清單列（觸控高度 ≥ 56pt）：標題、副標、右側數字或箭頭。
 * 箭頭：換頁的列用向右；在下方展開內容的列（傳 expanded）用向下／向上，不會讓人以為會換到另一頁；
 * 會離開 App 開外部網頁的列（傳 external）用「外部連結」圖示，先讓人知道按了會跳到瀏覽器。
 */
import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ExternalLink,
  type LucideIcon,
} from '@/components/common/icons';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';

import { AppText } from './AppText';

interface ListRowProps {
  title: string;
  subtitle?: string | null;
  right?: ReactNode;
  icon?: LucideIcon;
  iconColor?: string;
  onPress?: () => void;
  dimmed?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  /** 副標最多幾行（預設 2；說明型的靜態列傳 0 = 不截斷） */
  subtitleLines?: number;
  /** 副標下方（例：收藏清單的「已歇業」徽章）；放在文字欄裡，窄螢幕時不跟標題搶寬度 */
  footer?: ReactNode;
  /** 暫時不能按（例：沒有收藏可以清除）：仍念成按鈕並說「已停用」，標題與圖示變灰、不顯示箭頭 */
  disabled?: boolean;
  /** 按了會在下方展開內容（例：清除前的確認區）：螢幕閱讀器念出「已展開／已收合」；箭頭改成向下／向上（不是換頁） */
  expanded?: boolean;
  /** 按了會離開 App 開外部網頁（例：隱私權政策）：右側改成「外部連結」圖示；請一併給 accessibilityHint 說會開什麼 */
  external?: boolean;
}

export function ListRow({
  title,
  subtitle,
  right,
  icon: Icon,
  iconColor,
  onPress,
  dimmed,
  accessibilityLabel,
  accessibilityHint,
  subtitleLines = 2,
  footer,
  disabled,
  expanded,
  external,
}: ListRowProps) {
  const { colors } = useAppTheme();
  const inactive = Boolean(onPress && disabled);
  const Chevron = external ? ExternalLink : expanded === undefined ? ChevronRight : expanded ? ChevronUp : ChevronDown;
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : undefined}
      // 用 aria-expanded 而不是 accessibilityState：react-native-web 0.21 只認 aria-*（網頁才會有 aria-expanded），
      // iOS／Android 的 Pressable 也會把它併進 accessibilityState。「已停用」由下面的 disabled 帶出（兩邊都會念）
      aria-expanded={onPress ? expanded : undefined}
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      onPress={onPress}
      disabled={!onPress || inactive}
      style={({ pressed }) => [
        styles.row,
        { borderBottomColor: colors.border, backgroundColor: pressed ? colors.surfaceMuted : 'transparent' },
      ]}>
      {Icon ? <Icon size={22} color={inactive ? colors.textSecondary : (iconColor ?? colors.text)} /> : null}
      <View style={styles.texts}>
        <AppText variant="bodyStrong" color={dimmed || inactive ? 'textSecondary' : 'text'} numberOfLines={2}>
          {title}
        </AppText>
        {subtitle ? (
          <AppText variant="caption" color="textSecondary" numberOfLines={subtitleLines}>
            {subtitle}
          </AppText>
        ) : null}
        {footer}
      </View>
      {right}
      {onPress && !inactive ? <Chevron size={20} color={colors.textSecondary} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    paddingVertical: Spacing.sm,
    paddingHorizontal: Spacing.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  texts: { flex: 1, gap: 2 },
});
