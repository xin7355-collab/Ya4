/**
 * 底部 sheet 的外殼（DESIGN §5.3 篩選選項、APP_SPEC §4.4 合法性說明共用）：
 * 半透明遮罩（點一下關閉）＋從底部滑上來的卡片（上緣圓角、把手、安全區留白）。內容由呼叫端放。
 * - 「減少動態效果」開啟時改用淡入，不做整片滑入（DESIGN §7、HIG Motion）。
 * - 網頁版 Modal 會變成 role="dialog"：label 給它無障礙名稱；按 Esc 關閉、關閉後焦點回到打開它的按鈕（react-native-web）。
 * - iOS：卡片設 accessibilityViewIsModal，VoiceOver 不會跑到背後的畫面。
 */
import type { ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MaxContentWidth, Radius, Spacing, shadowFor } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';

interface BottomSheetProps {
  visible: boolean;
  onClose: () => void;
  /** 背後遮罩（點一下關閉）的無障礙名稱，例「關閉選項」 */
  closeLabel: string;
  /** 對話框的無障礙名稱（通常＝標題） */
  label: string;
  children: ReactNode;
}

export function BottomSheet({ visible, onClose, closeLabel, label, children }: BottomSheetProps) {
  const { colors, isDark } = useAppTheme();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReducedMotion();

  return (
    <Modal
      visible={visible}
      transparent
      animationType={reduceMotion ? 'fade' : 'slide'}
      onRequestClose={onClose}
      aria-label={label}>
      <View style={styles.root}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={closeLabel}
          onPress={onClose}
          style={[StyleSheet.absoluteFill, { backgroundColor: colors.overlay }]}
        />
        <View
          accessibilityViewIsModal
          style={[
            styles.sheet,
            shadowFor(isDark, 'raised'),
            { backgroundColor: colors.card, borderColor: colors.border, paddingBottom: insets.bottom + Spacing.lg },
          ]}>
          <View style={[styles.grabber, { backgroundColor: colors.border }]} />
          {children}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    borderTopLeftRadius: Radius.lg,
    borderTopRightRadius: Radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.sm,
    gap: Spacing.sm,
    maxHeight: '80%',
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
  },
  grabber: { width: 40, height: 4, borderRadius: 2, alignSelf: 'center', marginBottom: Spacing.xs },
});
