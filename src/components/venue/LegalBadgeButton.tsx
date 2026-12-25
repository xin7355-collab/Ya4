/**
 * 場地頁標題下方的合法性徽章（APP_SPEC §4.4、DESIGN §5.7）：「合法性」小標＋徽章＋問號圖示，整列是一個按鈕，
 * 點了打開說明（類別意義＋「以主管機關公告為準」，LegalInfoSheet）。
 * - 小標避免與場地類型的「公有市場」徽章混淆；問號圖示讓人知道點得開（只靠徽章看不出來）。
 * - 觸控範圍高 ≥ 44pt，寬度只到問號為止（整列全寬的話，捲動時容易誤觸）。
 * - 按鈕的無障礙名稱＝徽章念的（未查證時連提醒一起念），提示說點了會顯示說明。
 * - 未查證時下方固定一行提醒（不用點開也看得到）。
 */
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { CircleHelp } from '@/components/common/icons';
import { LegalBadge } from '@/components/venue/LegalBadge';
import { LegalInfoSheet } from '@/components/venue/LegalInfoSheet';
import { LEGAL_UNKNOWN_NOTICE } from '@/constants/attribution';
import { LEGAL_BASIS } from '@/constants/kinds';
import { MIN_TOUCH, Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { LEGAL_BADGE_HINT, legalBadgeAccessibilityLabel } from '@/lib/legalBasisInfo';
import type { LegalBasis } from '@/types/domain';

export function LegalBadgeButton({ basis }: { basis: LegalBasis }) {
  const { colors } = useAppTheme();
  const [open, setOpen] = useState(false);
  return (
    <View style={styles.box}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={legalBadgeAccessibilityLabel(basis)}
        accessibilityHint={LEGAL_BADGE_HINT}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [styles.button, { backgroundColor: pressed ? colors.surfaceMuted : 'transparent' }]}>
        {/* 徽章自己靠上（Badge 的 alignSelf）：外面包一層高度只有一行的列，三個才對得齊。直接放在 44pt 高的按鈕裡，
            徽章會貼著按鈕上緣，比左邊的字和右邊的問號高 11pt */}
        <View style={styles.row}>
          <AppText variant="caption" color="textSecondary">
            合法性
          </AppText>
          <LegalBadge basis={basis} />
          <CircleHelp size={18} color={colors.textSecondary} />
        </View>
      </Pressable>
      {LEGAL_BASIS[basis].verified ? null : (
        <AppText variant="caption" color="textSecondary">
          {LEGAL_UNKNOWN_NOTICE}
        </AppText>
      )}
      <LegalInfoSheet basis={basis} visible={open} onClose={() => setOpen(false)} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, flexWrap: 'wrap' },
  button: {
    alignSelf: 'flex-start',
    justifyContent: 'center',
    minHeight: MIN_TOUCH,
    // 按下時的底色有一點留白，不貼著文字；左邊用負的外距抵掉，徽章仍跟上下文字對齊
    paddingHorizontal: Spacing.xs,
    marginHorizontal: -Spacing.xs,
    borderRadius: Radius.sm,
  },
});
