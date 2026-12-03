/**
 * 新增／更新招商成功：用公開場地頁同一個 RecruitmentItem 顯示伺服器實際存下來的內容（整理過的日期、
 * 去掉空白的文字、實際狀態），不是表單上打的字。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CircleCheck, CirclePlus } from '@/components/common/icons';
import { RecruitmentItem } from '@/components/venue/RecruitmentItem';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import type { Recruitment } from '@/types/domain';

interface Props {
  title: string;
  recruitment: Recruitment;
  venueName: string;
  now: Date;
  /** 只有新增時有「再新增一筆」 */
  onAddAnother?: () => void;
  onBackToVenue: () => void;
}

export function SavedRecruitmentCard({ title, recruitment, venueName, now, onAddAnother, onBackToVenue }: Props) {
  const { colors } = useAppTheme();
  return (
    <View style={styles.box}>
      <Card>
        <View style={styles.box} accessibilityLiveRegion="polite">
          <View style={styles.row}>
            <CircleCheck size={24} color={colors.primary} />
            <AppText variant="heading" style={styles.flex} accessibilityRole="header">
              {title}
            </AppText>
          </View>
          <AppText variant="body">{venueName}</AppText>
          <RecruitmentItem recruitment={recruitment} now={now} />
          <AppText variant="caption" color="textSecondary">
            確認時間是現在；公開場地頁重新整理後就看得到。
          </AppText>
        </View>
      </Card>
      {onAddAnother ? <Button label="再新增一筆" icon={CirclePlus} onPress={onAddAnother} /> : null}
      <Button label="回到場地" variant={onAddAnother ? 'outline' : 'primary'} onPress={onBackToVenue} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  flex: { flex: 1 },
});
