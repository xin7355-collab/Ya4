/**
 * 營業時段／攤位費／招商三項狀態的徽章（場地清單、場地管理頁共用）。
 * 一律用外框樣式：深色模式的危險色（淺紅）配白字對比不夠，外框＋同色字在兩種主題都清楚；
 * 狀態同時用文字與圖示表示，不只靠顏色（缺＝驚嘆號、要更新＝時鐘、已確認＝✓）。
 */
import { StyleSheet, View } from 'react-native';

import { Badge } from '@/components/common/Badge';
import { CircleAlert, Clock } from '@/components/common/icons';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { factBadges, type FactKey, type FactState } from '@/lib/adminVenueList';

interface Props {
  states: Readonly<Record<FactKey, FactState>>;
}

export function FactBadges({ states }: Props) {
  const { colors } = useAppTheme();
  return (
    <View style={styles.row}>
      {factBadges(states).map((b) => (
        <Badge
          key={b.key}
          label={b.text}
          variant="outline"
          icon={b.state === 'missing' ? CircleAlert : b.state === 'stale' ? Clock : undefined}
          color={b.state === 'missing' ? colors.danger : b.state === 'stale' ? colors.warningText : colors.legal}
          accessibilityLabel={b.a11y}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.xs },
});
