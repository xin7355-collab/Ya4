/**
 * 固定免責區塊（warning 樣式，不可關閉）：攤位費與招商區塊一定要顯示（DESIGN §5.5、APP_SPEC §6.3）。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { TriangleAlert } from '@/components/common/icons';
import { DISCLAIMER_FEE_RECRUITMENT } from '@/constants/attribution';
import { Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';

export function Disclaimer({ text = DISCLAIMER_FEE_RECRUITMENT }: { text?: string }) {
  const { colors } = useAppTheme();
  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={`注意：${text}`}
      style={[styles.box, { backgroundColor: colors.warningBg, borderColor: colors.warningText }]}>
      <TriangleAlert size={18} color={colors.warningText} />
      <AppText variant="caption" color="warningText" style={styles.text}>
        {text}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    flexDirection: 'row',
    gap: Spacing.sm,
    alignItems: 'flex-start',
    padding: Spacing.md,
    borderRadius: Radius.sm,
    borderLeftWidth: 4,
  },
  text: { flex: 1 },
});
