/**
 * 「別名與簡介」成功：顯示伺服器實際存下來的內容（整理後的別名、簡介），不是表單上打的字。
 * 存了什麼、大家看不看得到（src/lib/adminVenueAbout.ts 的 updatedAboutOutcomeLines）；最後一行：不算重新確認，
 * 來源、可信度、確認時間都維持原本的，寫出上次確認多久以前（與「只改錯字」同一句 updatedVenueTrustLine）。
 * 簡介是使用者輸入的內容：只當文字顯示（可以選取複製）。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CircleCheck } from '@/components/common/icons';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { useClock } from '@/hooks/useClock';
import { updatedAboutOutcomeLines, type UpdatedVenueAbout } from '@/lib/adminVenueAbout';
import { updatedVenueTrustLine } from '@/lib/adminVenueEdit';

interface Props {
  venue: UpdatedVenueAbout;
  onBackToVenue: () => void;
}

export function UpdatedAboutCard({ venue, onBackToVenue }: Props) {
  const { colors } = useAppTheme();
  // 「上次確認多久以前」只看日期：換日時更新的共用時鐘
  const today = useClock('day');

  return (
    <View style={styles.box}>
      <Card>
        <View style={styles.box} accessibilityLiveRegion="polite">
          <View style={styles.row}>
            <CircleCheck size={24} color={colors.primary} />
            <AppText variant="heading" style={styles.flex} accessibilityRole="header">
              {`已更新「${venue.name}」的別名與簡介`}
            </AppText>
          </View>
          {updatedAboutOutcomeLines(venue).map((line) => (
            <AppText key={line} variant="body" selectable>
              {line}
            </AppText>
          ))}
          {venue.description ? (
            <AppText variant="caption" color="textSecondary" selectable>
              {venue.description}
            </AppText>
          ) : null}
          <AppText variant="caption" color="textSecondary">
            {updatedVenueTrustLine(venue, 'typo', today)}
          </AppText>
        </View>
      </Card>
      <Button label="回到場地" onPress={onBackToVenue} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  flex: { flex: 1 },
});
