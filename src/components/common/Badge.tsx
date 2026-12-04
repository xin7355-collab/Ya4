/**
 * 徽章（pill）：
 * - solid（預設）：實心底色＋白字＋圖示（可信度、時段、招商）
 * - outline：外框＝文字色、透明底（合法性；與可信度的實心樣式區分，DESIGN §2.6）
 * 字級 13pt（captionStrong，DESIGN §3.1 最小字級）；圖示＋文字並用，不只靠顏色。
 */
import type { LucideIcon } from '@/components/common/icons';
import { StyleSheet, View } from 'react-native';

import { Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';

import { AppText } from './AppText';

interface BadgeProps {
  label: string;
  /** solid：底色；outline：外框與文字色 */
  color?: string;
  textColor?: string;
  icon?: LucideIcon;
  variant?: 'solid' | 'outline';
  accessibilityLabel?: string;
}

export function Badge({
  label,
  color,
  textColor,
  icon: Icon,
  variant = 'solid',
  accessibilityLabel,
}: BadgeProps) {
  const { colors } = useAppTheme();
  const base = color ?? colors.secondary;
  const fg = variant === 'outline' ? (textColor ?? base) : (textColor ?? '#FFFFFF');
  return (
    <View
      accessible
      accessibilityLabel={accessibilityLabel ?? label}
      style={[
        styles.badge,
        variant === 'outline'
          ? { borderColor: base, borderWidth: 1.5, backgroundColor: 'transparent' }
          : { backgroundColor: base, borderColor: base, borderWidth: 1.5 },
      ]}>
      {Icon ? <Icon size={14} color={fg} /> : null}
      {/* 不截斷：字放大到一行放不下時換行（DESIGN §3.1：可信度不得被截斷） */}
      <AppText variant="captionStrong" color={fg} style={styles.text}>
        {label}
      </AppText>
    </View>
  );
}

/** 「示意」徽章：示意資料一律顯示 */
export function DemoBadge() {
  const { colors } = useAppTheme();
  return (
    <Badge
      label="示意"
      color={colors.demoBg}
      textColor={colors.demoText}
      accessibilityLabel="示意資料，非真實場地"
    />
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: Spacing.sm,
    paddingVertical: 1,
    borderRadius: Radius.pill,
    alignSelf: 'flex-start',
    // 徽章不比所在的欄寬；字太長時在徽章裡換行，不撐出畫面
    maxWidth: '100%',
  },
  text: { lineHeight: 18, flexShrink: 1 },
});
