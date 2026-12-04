/**
 * 畫面容器：主題背景＋安全區域。分頁首頁（無導覽列）用 edges=['top']。
 * footer：固定在畫面底部、不跟著捲動的內容（場地頁的行動列）。放在捲動區「下面」而不是疊在上面：
 * 內容區在 footer 上方結束，最後一張卡片一定捲得到、不會被蓋住，也不必量 footer 多高。
 * footer 自己負責底部安全區（Home 指示條）。
 * 網路橫幅（ADR-0016）：每一頁都有，放在捲動區上面（標題列正下方、不跟著捲動）。
 * networkQueries 傳這一頁的資料查詢：離線時說「更新於」幾點、重新整理失敗時說「資料暫時無法更新」；
 * 不傳（「我的」這類不用網路的頁）只在離線時說明。
 * 示意資料橫幅（APP_SPEC §3.4）：示意資料模式時在網路橫幅上面（一直都在的放上面，才不會跟著網路橫幅跳）。
 */
import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View, type ScrollViewProps, type ViewStyle } from 'react-native';
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';

import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';

import { DemoModeBanner } from './DemoModeBanner';
import { NetworkBanner, type NetworkBannerQuery } from './NetworkBanner';

interface ScreenProps {
  children: ReactNode;
  edges?: Edge[];
  scroll?: boolean;
  contentStyle?: ViewStyle;
  scrollProps?: ScrollViewProps;
  footer?: ReactNode;
  networkQueries?: readonly NetworkBannerQuery[];
}

export function Screen({
  children,
  edges = [],
  scroll = true,
  contentStyle,
  scrollProps,
  footer,
  networkQueries,
}: ScreenProps) {
  const { colors } = useAppTheme();
  return (
    <SafeAreaView edges={edges} style={[styles.root, { backgroundColor: colors.background }]}>
      <DemoModeBanner />
      <NetworkBanner queries={networkQueries} />
      {scroll ? (
        <ScrollView
          contentContainerStyle={[styles.content, contentStyle]}
          keyboardShouldPersistTaps="handled"
          // iOS：自動避開底部 Home 指示條等未被導覽列覆蓋的安全區
          contentInsetAdjustmentBehavior="automatic"
          {...scrollProps}>
          {children}
        </ScrollView>
      ) : (
        <View style={[styles.root, contentStyle]}>{children}</View>
      )}
      {footer}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: {
    paddingHorizontal: Spacing.lg,
    paddingBottom: Spacing.xxl,
    gap: Spacing.lg,
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
  },
});
