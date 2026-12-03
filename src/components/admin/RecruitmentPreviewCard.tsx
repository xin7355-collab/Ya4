/**
 * 招商表單的預覽與提醒：預覽用公開場地頁同一個 RecruitmentItem（送出前看到的就是攤販會看到的樣子，
 * 包含「實際狀態」：期限已過的「招商中」會直接顯示「已截止」）；提醒不擋送出，但一定看得到。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Card } from '@/components/common/Card';
import { TriangleAlert } from '@/components/common/icons';
import { RecruitmentItem } from '@/components/venue/RecruitmentItem';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import type { Recruitment } from '@/types/domain';

interface Props {
  preview: Recruitment | null;
  warnings: readonly string[];
  now: Date;
}

export function RecruitmentPreviewCard({ preview, warnings, now }: Props) {
  const { colors } = useAppTheme();
  return (
    <>
      <Card>
        <View style={styles.box}>
          <AppText variant="captionStrong" color="textSecondary">
            會存成這樣（攤販看到的寫法）
          </AppText>
          {preview ? (
            <RecruitmentItem recruitment={preview} now={now} />
          ) : (
            <AppText variant="body" color="textSecondary">
              選了招商狀態就會顯示預覽。
            </AppText>
          )}
        </View>
      </Card>
      {warnings.length > 0 ? (
        <Card>
          <View style={styles.box} accessibilityLiveRegion="polite">
            <View style={styles.row}>
              <TriangleAlert size={20} color={colors.warningText} />
              <AppText variant="bodyStrong" color="warningText" style={styles.flex}>
                送出前請再看一下
              </AppText>
            </View>
            {warnings.map((w) => (
              <AppText key={w} variant="body" color="warningText">
                {w}
              </AppText>
            ))}
          </View>
        </Card>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  flex: { flex: 1 },
});
