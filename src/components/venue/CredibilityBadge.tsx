/**
 * 可信度徽章：官方確認（綠 ShieldCheck）／近期確認（藍 BadgeCheck）／
 * 待驗證（灰 CircleHelp）／資料可能過時（橘 Clock），並附確認時間。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Badge } from '@/components/common/Badge';
import { CREDIBILITY } from '@/constants/kinds';
import { Spacing } from '@/constants/theme';
import { useClock } from '@/hooks/useClock';
import { computeFreshness, credibilityLabel, formatVerifiedAgo } from '@/lib/freshness';
import type { FreshnessFactType, VerificationLevel } from '@/types/domain';

interface Props {
  level: VerificationLevel;
  verifiedAt: string | null;
  factType: FreshnessFactType;
  /** 顯示「N 天前確認」 */
  showAgo?: boolean;
  /** 同一頁有其他依時間的判斷時傳入同一個「現在」（場地頁），兩邊才不會一個換了一個沒換；沒傳就用換日更新的共用時鐘 */
  now?: Date;
}

export function CredibilityBadge({ level, verifiedAt, factType, showAgo = true, now }: Props) {
  const today = useClock('day');
  const at = now ?? today;
  const freshness = computeFreshness(verifiedAt, factType, at);
  const meta = CREDIBILITY[credibilityLabel(level, freshness)];
  const ago = formatVerifiedAgo(verifiedAt, at);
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
