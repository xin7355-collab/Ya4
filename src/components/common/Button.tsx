import type { LucideIcon } from '@/components/common/icons';
import { ActivityIndicator, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { FontScaleCap } from '@/constants/fontScale';
import { MIN_TOUCH, Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';

import { AppText } from './AppText';

const OVER_MAP = { maxFontSizeMultiplier: FontScaleCap.mapControl };

/** danger：不能復原的動作（例：清除收藏的確認）。紅字紅框、透明底，danger 對卡片底的對比在 contrast 測試裡 */
type Variant = 'primary' | 'secondary' | 'outline' | 'danger';

interface ButtonProps {
  label: string;
  onPress?: () => void;
  variant?: Variant;
  icon?: LucideIcon;
  loading?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  /**
   * 畫面上有好幾顆同樣文字的按鈕時（例：每筆資料來源各一顆「開啟來源網頁」），給 VoiceOver 分得出來的名稱。
   * 必須以畫面上的字開頭（WCAG 2.5.3：語音控制說「點 開啟來源網頁」才點得到）。
   */
  accessibilityLabel?: string;
  accessibilityHint?: string;
  /** 疊在地圖上：字最多放大到 FontScaleCap.mapControl，不蓋住標記（DESIGN §3.1 的例外表） */
  overMap?: boolean;
}

export function Button({
  label,
  onPress,
  variant = 'primary',
  icon: Icon,
  loading,
  disabled,
  style,
  accessibilityLabel,
  accessibilityHint,
  overMap,
}: ButtonProps) {
  const { colors } = useAppTheme();
  const bg =
    variant === 'primary' ? colors.primary : variant === 'secondary' ? colors.secondary : 'transparent';
  const fg =
    variant === 'primary'
      ? colors.onPrimary
      : variant === 'secondary'
        ? colors.onSecondary
        : variant === 'danger'
          ? colors.danger
          : colors.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled || loading), busy: Boolean(loading) }}
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: bg,
          borderColor: variant === 'outline' ? colors.border : variant === 'danger' ? colors.danger : bg,
          opacity: disabled ? 0.5 : pressed ? 0.8 : 1,
        },
        style,
      ]}>
      {/* 圖示包一層 View：網頁版的 <svg> 預設會被長文字擠小（View 不會），字要換行的按鈕圖示就只剩一小點 */}
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : Icon ? (
        <View>
          <Icon size={20} color={fg} />
        </View>
      ) : null}
      {/* 窄螢幕（320pt）或大字級時換行，不截成「Apple 地…」（design-qa TRUNCATED）；
          不限行數：輔助字級（約 3.6 倍）下兩行也放不下「Google 地圖」 */}
      <AppText variant="bodyStrong" color={fg} style={styles.label} {...(overMap ? OVER_MAP : null)}>
        {label}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: MIN_TOUCH + 4,
    paddingHorizontal: Spacing.lg,
    // 一行字時高度由 minHeight 決定；字換成兩行（「打給花蓮縣鳳林鎮公所」＋號碼）時上下要留白，不然字貼著框線
    paddingVertical: Spacing.sm,
    borderRadius: Radius.md,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.sm,
  },
  label: { flexShrink: 1, textAlign: 'center' },
});
