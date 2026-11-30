/**
 * 合法性徽章（DESIGN §2.6、§5.7）：外框 pill＋圖示＋文字。
 * 已查證類別用 `legal` 色＋Scale；未查證用灰色 `legalUnknown`＋ShieldQuestion＋「合法性未查證」。
 * `withNotice`：詳情頁在未查證徽章下方加一行提醒。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Badge } from '@/components/common/Badge';
import { LEGAL_UNKNOWN_NOTICE } from '@/constants/attribution';
import { LEGAL_BASIS } from '@/constants/kinds';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import type { LegalBasis } from '@/types/domain';

export function LegalBadge({
  basis,
  withNotice = false,
  withLabel = false,
}: {
  basis: LegalBasis;
  /** 未查證時在下方加一行提醒（詳情頁） */
  withNotice?: boolean;
  /** 前面加「合法性」小標（詳情頁：避免與場地類型「公有市場」徽章混淆） */
  withLabel?: boolean;
}) {
  const { colors } = useAppTheme();
  const meta = LEGAL_BASIS[basis];
  const color = meta.verified ? colors.legal : colors.legalUnknown;
  const badge = (
    <Badge
      variant="outline"
      label={meta.label}
      icon={meta.icon}
      color={color}
      accessibilityLabel={meta.verified ? `合法性：${meta.label}` : `合法性未查證。${meta.description}`}
    />
  );
  const row = withLabel ? (
    <View style={styles.row}>
      <AppText variant="caption" color="textSecondary">
        合法性
      </AppText>
      {badge}
    </View>
  ) : (
    badge
  );
  if (!withNotice || meta.verified) return row;
  return (
    <View style={styles.box}>
      {row}
      <AppText variant="caption" color="textSecondary">
        {LEGAL_UNKNOWN_NOTICE}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
});
