/**
 * 可信度徽章：官方確認（綠 ShieldCheck）／近期確認（藍 BadgeCheck）／
 * 待驗證（灰 CircleHelp）／資料可能過時（橘 Clock），並附確認時間。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Badge } from '@/components/common/Badge';
import { CREDIBILITY } from '@/constants/kinds';
import { Spacing } from '@/constants/theme';
import { computeFreshness, credibilityLabel, formatVerifiedAgo } from '@/lib/freshness';
import type { FreshnessFactType, VerificationLevel } from '@/types/domain';

interface Props {
  level: VerificationLevel;
  verifiedAt: string | null;
  factType: FreshnessFactType;
  /** 顯示「N 天前確認」 */
  showAgo?: boolean;
  now?: Date;
}

export function CredibilityBadge({ level, verifiedAt, factType, showAgo = true, now }: Props) {
  const freshness = computeFreshness(verifiedAt, factType, now);
  const meta = CREDIBILITY[credibilityLabel(level, freshness)];
  const ago = formatVerifiedAgo(verifiedAt, now);
  return (
    <View style={styles.row}>
      <Badge
        label={meta.label}
        icon={meta.icon}
        color={meta.solid}
        accessibilityLabel={`${meta.label}，${ago}`}
      />
      {showAgo ? (
        <AppText variant="caption" color="textSecondary">
          {ago}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, flexWrap: 'wrap' },
});
